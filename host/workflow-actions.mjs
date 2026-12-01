import { COMFY_URL, CUSTOM_WORKFLOW, normalizeWorkflowMetadata, workflowCapabilities } from './config.mjs';
import { compileWorkflowCanvas, detectWorkflowBindings, resolveWorkflowBinding } from '../providers/generate.mjs';
import { discoverWorkflows, loadWorkflowFile, recycleWorkflowFile, saveWorkflowGraph, validateWorkflowGraph, workflowFileName } from './workflows.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const slotKeys = ['prompt', 'width', 'height', 'ratio', 'megapixels', 'seed'];

function checkedBindings(graph, bindings = {}) {
  if (!record(bindings) || Object.keys(bindings).some(key => ![...slotKeys, 'images', 'ratioValues'].includes(key))) {
    throw Error('Unsupported workflow bindings.');
  }
  const used = new Set();
  function check(slot, type) {
    const {inputs, key} = resolveWorkflowBinding(graph, slot);
    if (typeof inputs[key] !== type || used.has(slot)) {
      throw Error(`Invalid or duplicate workflow binding: ${slot}`);
    }
    used.add(slot);
  }
  for (const key of slotKeys) if (Object.hasOwn(bindings, key)) check(bindings[key], ['prompt', 'ratio'].includes(key) ? 'string' : 'number');
  if (Object.hasOwn(bindings, 'images')) {
    if (!Array.isArray(bindings.images)) throw Error('Image bindings must be an ordered list of node inputs.');
    for (const slot of bindings.images) check(slot, 'string');
  }
  const direct = 'width' in bindings || 'height' in bindings;
  const selector = ['ratio', 'megapixels', 'ratioValues'].some(key => Object.hasOwn(bindings, key));
  if (direct && (selector || !bindings.width || !bindings.height)) throw Error('Supply both width and height bindings, or a ratio selector.');
  if (selector) {
    const values = bindings.ratioValues;
    if (!bindings.ratio || !bindings.megapixels || !record(values) || !Object.keys(values).length || Object.entries(values).some(([key, value]) => !/^[1-9]\d*:[1-9]\d*$/.test(key) || typeof value !== 'string' || !value)) {
      throw Error('A ratio selector requires ratio, megapixels, and ratioValues bindings.');
    }
    const {inputs, key} = resolveWorkflowBinding(graph, bindings.ratio);
    if (!Object.values(values).includes(inputs[key])) {
      throw Error('Ratio bindings must include the graph’s saved ratio label.');
    }
  }
  return structuredClone(bindings);
}

function makeDraft(graph, metadata, name, url = COMFY_URL, sourceId) {
  validateWorkflowGraph(graph);
  const bindings = checkedBindings(graph, metadata.bindings);
  for (const [field, available] of [
    ['supportsPrompt', bindings.prompt], ['supportsImages', bindings.images?.length],
    ['resolutionEnabled', bindings.width || bindings.megapixels],
  ]) {
    if (metadata[field] === true && !available) throw Error(`${field} requires a corresponding workflow binding.`);
  }
  const clean = normalizeWorkflowMetadata({...metadata, format:'api', bindings});
  return {name, url, graph:structuredClone(graph), ...clean, ...(sourceId && {sourceId})};
}

function describe(draft) {
  if (!draft) return null;
  const {name, sourceId} = draft;
  return {name, ...(sourceId && {workflow_id:sourceId}), ...workflowCapabilities(draft)};
}

export function createWorkflowActions(state, files = {discoverWorkflows, loadWorkflowFile, recycleWorkflowFile, saveWorkflowGraph}, analyze = detectWorkflowBindings, compile = compileWorkflowCanvas) {
  const drafts = new Map();
  function currentDraft(sessionId, selection) {
    const entry = drafts.get(sessionId);
    if (!entry || selection.id !== entry.id || selection.customEpoch !== entry.epoch || selection.workflowFolder !== entry.folder) return undefined;
    return entry.draft;
  }
  function storeDraft(sessionId, selection, draft) {
    drafts.set(sessionId, {id:selection.id, epoch:selection.customEpoch, folder:selection.workflowFolder, draft});
  }
  function resolveSelection(sessionId, selection) {
    if (!selection?.custom) return selection;
    const draft = currentDraft(sessionId, selection);
    if (!draft) return {...selection, noWorkflow:true};
    return {...selection, ...draft, ...workflowCapabilities(draft), draft:true, resolution:draft.resolutions[0]};
  }
  function overview(sessionId, selection) {
    const draft = describe(currentDraft(sessionId, selection));
    const active = selection.custom
      ? draft && {kind:'draft', ...draft}
      : {kind:'saved', workflow_id:selection.id.slice('comfy:'.length), name:selection.name};
    return {active, draft};
  }
  async function execute(sessionId, selection, args, signal, stillSelected) {
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (!stillSelected()) throw Error('The ComfyUI selection changed. Try again.');
    };
    assertCurrent();
    args = { ...args };
    if (args.workflow_id === '' && args.action !== 'discard') delete args.workflow_id;
    if (args.name === '') delete args.name;
    const {action, workflow_id:id} = args;
    const allowed = {
      list:[], inspect:['workflow_id'], load:['workflow_id'], discard:['workflow_id'], save:['name'],
      draft:['graph','name','resolutions'],
    };
    if (!Object.hasOwn(allowed, action) || Object.keys(args).some(key => key !== 'action' && !allowed[action].includes(key))) {
      throw Error('Unsupported arguments for this workflow action.');
    }
    const current = () => overview(sessionId, selection);
    if (id !== undefined && (typeof id !== 'string' || !id)) throw Error('A workflow ID is required.');
    const selectedId = selection.custom ? undefined : selection.id.slice('comfy:'.length);
    if (action === 'inspect' && id === undefined && selection.custom) {
      const draft = currentDraft(sessionId, selection);
      return {...current(), ...(draft && {graph:structuredClone(draft.graph)})};
    }
    if (action === 'draft') {
      const name = workflowFileName(args.name).slice(0, -'.json'.length);
      const graph = args.graph;
      validateWorkflowGraph(graph);
      const {resolutions} = normalizeWorkflowMetadata({format:'api', resolutions:args.resolutions});
      const url = resolveSelection(sessionId, selection).url ?? COMFY_URL;
      const {bindings, warnings} = await analyze(graph, url, signal);
      const draft = makeDraft(graph, {bindings, resolutions, resolutionEnabled:resolutions.length > 1 ? undefined : false}, name, url);
      const active = await state.activateWorkflow(sessionId, CUSTOM_WORKFLOW, assertCurrent, target => storeDraft(sessionId, target, draft));
      return {...overview(sessionId, active), ...(warnings?.length ? {warnings} : {})};
    }
    if (action === 'save' || action === 'discard') return state.mutateWorkflowLibrary(async ({folder, workflows, editWorkflows, activateSavedWorkflow, onFileChanged}) => {
      assertCurrent();
      if (action === 'save') {
        const draft = currentDraft(sessionId, selection);
        if (!draft) throw Error('There is no workflow draft to save.');
        const name = args.name === undefined ? `${draft.name}.json` : args.name;
        const saved = await files.saveWorkflowGraph(folder, name, draft.graph);
        // Once the file exists, finish registration and activation in this queue entry.
        onFileChanged();
        const {graph, sourceId, ...metadata} = draft;
        try {
          await editWorkflows(folder, rows => [...rows.filter(row => row.id !== saved.id || row.path !== saved.path), {...metadata, ...saved}]);
        } catch (error) {
          throw Error(`Saved ${saved.path}, but Imagen could not register it: ${error.message}`);
        }
        const active = activateSavedWorkflow(sessionId, saved.id, () => drafts.delete(sessionId));
        return {...overview(sessionId, active), saved};
      }
      if (id === undefined && (!selectedId || !workflows.some(row => row.id === selectedId && row.path))) {
        throw Error('The current selection has no workflow file to recycle.');
      }
      const target = await findFile(folder, id ?? selectedId);
      assertCurrent();
      await files.recycleWorkflowFile(folder, target.path);
      onFileChanged();
      if (workflows.some(row => row.id === target.id && row.path === target.path)) {
        try {
          await editWorkflows(folder, rows => rows.filter(row => row.id !== target.id || row.path !== target.path));
        } catch (error) {
          throw Error(`Moved ${target.path} to the Recycle Bin, but Imagen could not remove its registration: ${error.message}`);
        }
      }
      return {discarded:target, ...(selectedId === target.id ? {active:null, draft:describe(currentDraft(sessionId, selection))} : current())};
    });

    const {folder, workflows} = state.workflowLibrary();
    if (action === 'list') return {workflows:workflows.map(({id,name}) => ({id,name})), ...current()};
    const lookupId = id === undefined && action === 'inspect' ? selectedId : id;
    if (typeof lookupId !== 'string' || !lookupId) throw Error('A workflow ID is required.');
    const configured = workflows.find(row => row.id === lookupId);
    if (action === 'load' && !configured) throw Error('This workflow is not configured in Imagen. Use list to find available workflows.');
    const entry = configured ?? await findFile(folder, lookupId);
    const saved = entry.path ? await files.loadWorkflowFile(folder, entry.path) : {format:'api', graph:entry.graph};
    const url = entry.url ?? COMFY_URL;
    if (action === 'inspect') {
      const {graph} = saved.format === 'canvas' ? await compile(saved.canvas, url, signal, {inspect:true}) : saved;
      assertCurrent();
      return {workflow:{id:entry.id, name:entry.name}, graph:structuredClone(graph), ...current()};
    }
    const {graph, bindings, warnings} = saved.format === 'canvas'
      ? await compile(saved.canvas, url, signal)
      : {graph:saved.graph, ...(Object.keys(configured?.bindings ?? {}).length ? {bindings:configured.bindings} : await analyze(saved.graph, url, signal))};
    // Keep save-as distinct from the loaded original, which is never overwritten.
    const draft = makeDraft(graph, {...configured, bindings}, `${entry.name} copy`, url, lookupId);
    const active = await state.activateWorkflow(sessionId, `comfy:${lookupId}`, assertCurrent, target => storeDraft(sessionId, target, draft), configured);
    return {...overview(sessionId, active), ...(warnings?.length ? {warnings} : {})};
  }
  async function findFile(folder, id) {
    if (typeof id !== 'string' || !/^wf-[a-f0-9]{24}$/.test(id)) throw Error('A workflow library ID is required.');
    const entry = (await files.discoverWorkflows(folder)).find(row => row.id === id);
    if (!entry) throw Error('Workflow file not found in the configured ComfyUI library.');
    return entry;
  }
  return {execute, resolveSelection};
}
