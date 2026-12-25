import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Schema from '@deepseek-ai/schemastery';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { endpoint, listModels } from '../providers/generate.mjs';
import { mediaProtocolNames as protocols, normalizeProfile, resolveProfile } from '../providers/capabilities.mjs';

import { workflowId, validPath } from './workflows.mjs';
export const CUSTOM_WORKFLOW = 'comfy:@custom';
export const COMFY_URL = 'http://127.0.0.1:8188';
export class ConfigRevisionConflict extends Error {}
const presetRatios = ['1:1','4:3','3:4','3:2','2:3','16:9','9:16','21:9'];
const CREDENTIAL_SCOPE = 'dsh-imagen';
// Same preview as DSH credentials-local: leave at least eight characters hidden.
function maskCredential(value) {
  const chars = Array.from(value);
  const prefix = chars.findIndex(c => c === '-' || c === '_') + 1 + 5;
  const hidden = chars.length - prefix - 4;
  return hidden < 8 ? '•'.repeat(chars.length) : chars.slice(0,prefix).join('') + '•'.repeat(hidden) + chars.slice(-4).join('');
}
function typedKey(value) {
  if (value === undefined || value === '') return;
  if (typeof value !== 'string' || !/^[\x21-\x7e]+$/.test(value.trim())) throw Error('Invalid API key format.');
  return value.trim();
}
const originOf = url => new URL(url).origin;
const providerKey = id => credentialKey(CREDENTIAL_SCOPE, `provider-${id}`);
const legacyKey = (id, url) => credentialKey(CREDENTIAL_SCOPE, `endpoint-${createHash('sha256').update(JSON.stringify([id, endpoint(url)])).digest('hex')}`);
const presetSchema = Schema.array(Schema.number().min(1).step(1));
const outputTypes = ['image', 'gif'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasSizeBindings = bindings => Boolean((bindings?.width && bindings.height) || (bindings?.ratio && bindings.megapixels && bindings.ratioValues));

export function workflowCapabilities(row) {
  const apiGraph = row.format === 'api' || !row.path;
  return {
    supportsPrompt: row.supportsPrompt !== false && (!apiGraph || Boolean(row.bindings?.prompt)),
    supportsImages: row.supportsImages !== false && Boolean(row.bindings?.images?.length),
    resolutionEnabled: row.resolutionEnabled !== false && (!apiGraph || hasSizeBindings(row.bindings)),
    aspectRatioEnabled: row.resolutionEnabled !== false && (!apiGraph || hasSizeBindings(row.bindings)),
    outputTypes: ['image'], resolutions: presets(row),
  };
}

export function normalizeWorkflowMetadata(item) {
  if (item.outputTypes !== undefined && (!Array.isArray(item.outputTypes) || item.outputTypes.length !== 1 || item.outputTypes[0] !== 'image')) {
    throw Error('ComfyUI workflows currently support image output only.');
  }
  const capabilities = workflowCapabilities(item);
  const {aspectRatioEnabled, ...persisted} = capabilities;
  return {...persisted, ...(item.bindings && {bindings:item.bindings})};
}

function presets({resolutions = [1024]}) {
  if (!Array.isArray(resolutions) || !resolutions.length) throw Error('Enter at least one resolution preset.');
  if (resolutions.some(n => !Number.isSafeInteger(n) || n <= 0)) throw Error('Resolution presets must be positive whole pixel counts.');
  if (new Set(resolutions).size !== resolutions.length) throw Error('Each resolution preset must be unique.');
  return [...resolutions];
}

const authModes = ['bearer','google'];
const profileSchema = {
  protocol:Schema.union(protocols),capabilities:Schema.object({}).loose(),defaults:Schema.object({}).loose(),
  videoProtocolConfig:Schema.object({}).loose(),imageProtocolConfig:Schema.object({}).loose(),
  routeVariant:Schema.string(),extensions:Schema.array(Schema.object({}).loose()),
};
const pixelOrTier = Schema.union([Schema.number(), Schema.string()]);
export const Config = Schema.object({
  mediaPresets: Schema.array(Schema.object({name:Schema.string(), ...profileSchema})),
  connections: Schema.array(Schema.object({
    id: Schema.string().pattern(/^[a-z0-9][a-z0-9-]{0,63}$/),
    name: Schema.string(), url: Schema.string(), protocol:Schema.union(protocols), auth:Schema.union(authModes),
    allowPublicUploads:Schema.boolean(),
    models: Schema.array(Schema.object({
      id: Schema.string(), name: Schema.string(), ...profileSchema, showResolution:Schema.boolean(),
      resolutions: Schema.array(pixelOrTier).default([1024]), ratios: Schema.array(Schema.string()),
      supportsImages: Schema.boolean().default(false), resolutionEnabled: Schema.boolean().default(true),
      outputTypes: Schema.array(Schema.union([...outputTypes,'svg','video'])).default(['image']),
    })),
  })).default([]),
  workflowFolder: Schema.string().default(''),
  workflows: Schema.array(Schema.object({
    id: Schema.string().pattern(/^[a-z0-9][a-z0-9-]{0,63}$/), name: Schema.string(), url: Schema.string(),
    supportsPrompt: Schema.boolean(), supportsImages: Schema.boolean(), resolutionEnabled: Schema.boolean(),
    outputTypes: Schema.array(Schema.union(['image'])).default(['image']), format: Schema.union(['api', 'canvas']),
    path: Schema.string(), resolutions: presetSchema.default([1024]),
    graph: Schema.object({}).loose(), bindings: Schema.object({}).loose(),
  })).default([]),
  lastSelection: Schema.object({id:Schema.string(),resolution:pixelOrTier,videoId:Schema.string(),videoResolution:pixelOrTier}),
  kreaEnabled: Schema.boolean().default(false),
  background: Schema.boolean().default(false),
}).volatile();

export function validateConfig(input) {
  if (!input || typeof input !== 'object') throw Error('Expected an Imagen configuration object.');
  const names = new Set();
  const mediaPresets = (input.mediaPresets ?? []).map(row=>{
    const name=typeof row.name==='string' && row.name.trim();
    if (!name || names.has(name)) throw Error('Each media preset needs a unique name.');
    names.add(name);
    return {name,...normalizeProfile(row)};
  });
  const connections = (input.connections || []).map((item) => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id || '') || typeof item.name !== 'string') throw Error('Each API connection needs a valid id and name.');
    const url = endpoint(item.url);
    if (item.protocol && !protocols.includes(item.protocol) || item.auth && !authModes.includes(item.auth)) throw Error('Unknown protocol or authentication mode.');
    const modelIds = new Set();
    const models = (item.models || []).map(model => {
      const id = typeof model.id === 'string' ? model.id.trim() : '';
      if (!id) throw Error('Every model needs an id.');
      if (modelIds.has(id)) throw Error(`Duplicate model id: ${id}`);
      modelIds.add(id);
      const name = String(model.name ?? '').trim();
      if (model.protocol || model.capabilities?.outputTypes) {
        const profile = resolveProfile(model,item.protocol);
        const c = profile.capabilities;
        return {id,...(name && name!==id && {name}),...profile,
          showResolution:model.showResolution??(c.resolutions?.length>1), resolutions:c.resolutions??[],ratios:c.ratios??[],
          outputTypes:c.outputTypes,supportsImages:c.maxImages>0,resolutionEnabled:Boolean(c.resolutions?.length||c.customSize)};
      }
      const resolutions = presets(model);
      const ratios = [...presetRatios];
      const outputs = model.outputTypes === undefined ? ['image'] : model.outputTypes;
      if (!Array.isArray(outputs) || !outputs.length || outputs.some(type => !outputTypes.includes(type)) || new Set(outputs).size !== outputs.length) {
        throw Error('Select at least one distinct output type (image or GIF).');
      }
      // Older Imagen versions materialized the ID as the default display name.
      return { id, ...(name && name !== id && {name}), resolutions, ratios, outputTypes: outputTypes.filter(type => outputs.includes(type)), resolutionEnabled: model.resolutionEnabled !== false, supportsImages: model.supportsImages === true };
    });
    return { id: item.id, name: item.name, url, ...(item.protocol && {protocol:item.protocol}),...(item.auth && {auth:item.auth}),
      ...(item.allowPublicUploads===true && {allowPublicUploads:true}),models };
  });
  const workflows = (input.workflows || []).map(item => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id || '') || typeof item.name !== 'string') throw Error('Each workflow needs a valid id and name.');
    const {id, name, path, format, graph, bindings} = item;
    if (bindings !== undefined && !record(bindings)) throw Error(`Workflow ${name} needs a bindings object.`);
    if (path) {
      if (!input.workflowFolder || !validPath(path) || id !== workflowId(path) || (format !== undefined && !['api', 'canvas'].includes(format))) throw Error('Invalid saved workflow source.');
      return {id, name, path, ...(format && {format}), ...(item.url && {url:endpoint(item.url)}), ...normalizeWorkflowMetadata(item)};
    }
    if (!record(graph)) throw Error(`Workflow ${name} needs a prompt graph object.`);
    if (!record(bindings)) throw Error(`Workflow ${name} needs a bindings object.`);
    return {id, name, url:endpoint(item.url), graph, ...normalizeWorkflowMetadata({...item, format:'api'})};
  });
  if (new Set(connections.map(row => row.id)).size !== connections.length || new Set(workflows.map(row => row.id)).size !== workflows.length) throw Error('Duplicate Imagen configuration id.');
  const choice = input.lastSelection;
  const lastSelection = typeof choice?.id === 'string' && choice.id
    ? { id: choice.id,
      ...(Number.isSafeInteger(choice.resolution) || typeof choice.resolution==='string' ? { resolution: choice.resolution } : {}),
      ...(choice.videoId && typeof choice.videoId==='string' && {videoId:choice.videoId}),
      ...(Number.isSafeInteger(choice.videoResolution)||typeof choice.videoResolution==='string'?{videoResolution:choice.videoResolution}:{})
    } : undefined;
  return { ...(lastSelection && { lastSelection }), ...(mediaPresets.length && {mediaPresets}), connections, workflows, workflowFolder:String(input.workflowFolder || '').trim(), kreaEnabled: input.kreaEnabled === true, background: input.background === true };
}

export function createConfiguration(ctx, initial, onChange = () => {}, onWorkflowActivated = () => {}) {
  // The picker owns lastSelection, not the settings form or its revision.
  let {lastSelection, ...config} = initial;
  let configRevision = randomUUID(), nextCustomEpoch = 0, nextSelectionRevision = 0;
  let pending = Promise.resolve();
  function serialize(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }
  // A provider owns its key. Remember the approved origin alongside it, so an
  // external config edit cannot silently redirect authenticated requests.
  async function credential({id,url}) {
    const store = ctx.credentials;
    if (!store) return;
    const saved = await store.readRecord(providerKey(id));
    if (saved?.kind === 'grant') return saved.payload;
    const legacy = await store.readRecord(legacyKey(id,url));
    if (legacy?.kind === 'api-key' && legacy.key) return {key:legacy.key, origin:originOf(url), legacy:true};
  }
  async function apiKey(id, url) {
    const row = config.connections.find(c => c.id === id && c.url === endpoint(url));
    if (!row) return;
    const saved = await credential(row);
    if (saved && saved.origin !== originOf(url)) throw Error('Review and save the new provider address in Imagen settings before using the saved key.');
    return saved?.key;
  }
  async function publicConfig() {
    const saved = structuredClone(config);
    return {
      ...saved, configRevision,
      connections: await Promise.all(saved.connections.map(async row => {
        const stored = await credential(row);
        const info = await ctx.credentials?.describeRecord?.(stored?.legacy ? legacyKey(row.id,row.url) : providerKey(row.id));
        return { ...row, hasKey: Boolean(stored?.key), keyPreview:stored?.key ? maskCredential(stored.key) : '',
          keyWritable:!!ctx.credentials && info?.writable !== false, keyNeedsApproval:!!stored && stored.origin !== originOf(row.url) };
      })),
    };
  }
  const selections = new Map();
  const isVideo=option=>option?.outputTypes?.includes('video');
  function tier(active,value) {
    const explicit=active?.resolutionEnabled && active.showResolution!==false && active.resolutions.includes(value);
    const resolution=!active || active.custom ? '' : explicit ? value : active.protocol ? active.defaults.resolution??'' : active.resolutions[0];
    return {resolution,explicit};
  }
  function selection(sessionId) {
    const key = String(sessionId);
    const current = selections.get(key) ?? (lastSelection?.id === CUSTOM_WORKFLOW ? {} : lastSelection) ?? {};
    const options = [];
    for (const connection of config.connections) for (const model of connection.models) options.push({ id: `api:${connection.id}:${model.id}`, name: model.name || model.id, providerName: connection.name, resolutionEnabled: model.resolutionEnabled !== false, kind: 'api', resolutions: model.resolutions, ratios: model.ratios, supportsImages: model.supportsImages, outputTypes: model.outputTypes,
      ...(model.protocol && {showResolution:model.showResolution,defaults:model.defaults,protocol:model.protocol}) });
    for (const workflow of config.workflows) options.push({ id: `comfy:${workflow.id}`, name: workflow.name, providerName: 'ComfyUI', kind:'comfy', ratios:[...presetRatios], ...workflowCapabilities(workflow) });
    const custom = config.workflowFolder || config.workflows.length || current.id === CUSTOM_WORKFLOW
      ? {id:CUSTOM_WORKFLOW, name:'Custom workflow', providerName:'ComfyUI', kind:'comfy', custom:true, resolutionEnabled:false, resolutions:[]}
      : undefined;
    const previous=options.find(o=>o.id===current.id);
    const legacyVideo=isVideo(previous)&&!current.videoId;
    const active = current.id === CUSTOM_WORKFLOW ? custom : current.id ? (!isVideo(previous)?previous:undefined) : options.find(o=>!isVideo(o));
    const video = legacyVideo ? previous : current.videoId ? options.find(o=>o.id===current.videoId&&isVideo(o)) : !current.id ? options.find(isVideo) : undefined;
    if (custom) options.push(custom);
    const imageTier=tier(active,current.resolution),videoTier=tier(video,legacyVideo?current.resolution:current.videoResolution);
    const imageChoice={id:active?.id??(current.id||video?'off':''),resolution:imageTier.resolution};
    const videoChoice={id:video?.id??'off',resolution:videoTier.resolution};
    if (!selections.has(key)&&(imageChoice.id||video)) selections.set(key,{id:imageChoice.id||'off',...(imageTier.explicit&&{resolution:imageChoice.resolution}),videoId:videoChoice.id,...(videoTier.explicit&&{videoResolution:videoChoice.resolution})});
    return {...(active||!video?imageChoice:videoChoice),image:imageChoice,video:videoChoice,options};
  }
  function commitSelection(sessionId, choice) {
    const {videoId,videoResolution}=selections.get(String(sessionId))??{};
    selections.set(String(sessionId), {videoId,videoResolution,...choice, selectionRevision:++nextSelectionRevision});
  }
  function commitWorkflowSelection(sessionId, id, updateDraft) {
    const current = selection(sessionId);
    const target = current.options.find(option => option.id === id && option.kind === 'comfy');
    if (!target) throw Error('Unknown Imagen workflow.');
    const choice = target.custom
      ? {id, customEpoch:++nextCustomEpoch}
      : {id, resolution:current.id === id ? current.resolution : target.resolutions[0]};
    // Observers only see the committed selection and draft.
    updateDraft({id, customEpoch:choice.customEpoch, workflowFolder:config.workflowFolder});
    commitSelection(sessionId, choice);
    onWorkflowActivated(String(sessionId));
    return getSelection(sessionId);
  }
  function activateWorkflow(sessionId, id, assertCurrent, installDraft, expectedTarget) {
    return serialize(() => {
      assertCurrent();
      if (expectedTarget && !isDeepStrictEqual(config.workflows.find(row => row.id === expectedTarget.id), expectedTarget)) {
        throw Error('The configured workflow changed. Try again.');
      }
      return commitWorkflowSelection(sessionId, id, installDraft);
    });
  }
  function setSelection(sessionId, id, resolution,slot) {
    return serialize(() => persistSelection(sessionId, id, resolution,slot));
  }
  async function persistSelection(sessionId, id, resolution,slot) {
    const catalog=selection(sessionId), target=catalog.options.find(o=>o.id===id);
    const video=slot==='video'||slot===undefined&&isVideo(target);
    if (slot!==undefined&&!['image','video'].includes(slot)||target&&!!isVideo(target)!==!!video) throw Error('Invalid Imagen model slot.');
    const choice = { id };
    if (id === CUSTOM_WORKFLOW) {
      const current = selection(sessionId);
      if (!current.options.some(option => option.id === id)) throw Error('Unknown Imagen model or workflow.');
      if (current.id !== id) commitSelection(sessionId, {...choice, customEpoch:++nextCustomEpoch});
      return selection(sessionId);
    }
    if (id !== 'off') {
      const active = selection(sessionId).options.find(option => option.id === id);
      if (!active) throw Error('Unknown Imagen model or workflow.');
      if (active.protocol && (!active.resolutionEnabled || active.showResolution===false || resolution==='' || resolution===undefined)) resolution = undefined;
      else {
        if (!active.resolutionEnabled) resolution = active.resolutions[0];
        if (!active.resolutions.includes(resolution)) throw Error('Unsupported resolution for this model or workflow.');
        choice.resolution = resolution;
      }
    }
    const editor = ctx.get('configEditor');
    const entry = ctx.fiber.entry;
    if (!editor || entry === undefined) throw Error('Configuration cannot be saved in this profile.');
    const previous=selections.get(String(sessionId))??{id:'off'};
    const next=video ? {...previous,videoId:id,videoResolution:choice.resolution} : {...choice,videoId:previous.videoId,videoResolution:previous.videoResolution};
    const saved=next.id===CUSTOM_WORKFLOW ? {id:'off'} : {id:next.id,...(next.resolution!=null&&{resolution:next.resolution})};
    if (next.videoId && (video||next.videoId!=='off'||catalog.options.some(isVideo))) Object.assign(saved,{videoId:next.videoId,...(next.videoResolution!=null&&{videoResolution:next.videoResolution})});
    await editor.edit(entry, current => ({ ...current, lastSelection: saved }));
    lastSelection = saved;
    if (video) selections.set(String(sessionId),next);
    else commitSelection(sessionId,next);
    return selection(sessionId);
  }
  function getSelection(sessionId,slot) {
    const state = selection(sessionId);
    if (!slot) {
      const image=getSelection(sessionId,'image'),video=getSelection(sessionId,'video');
      return image&&video?{...image,videoSelection:video}:image??video;
    }
    Object.assign(state,state[slot]);
    const choice = state.options.find(option => option.id === state.id);
    if (!choice) return undefined;
    const {customEpoch, selectionRevision} = selections.get(String(sessionId))??{};
    if (choice.custom) return {...choice, customEpoch, selectionRevision, workflowFolder:config.workflowFolder, url:COMFY_URL, background:config.background};
    if (choice.kind === 'api') {
      const [, connectionId, ...modelParts] = choice.id.split(':');
      const connection = config.connections.find(row => row.id === connectionId);
      const modelId = modelParts.join(':');
      const model = connection.models.find(row => row.id === modelId);
      return { ...choice,...resolveProfile(model,connection.protocol), legacy:!model.protocol,auth:connection.auth||'bearer',
        ...(connection.allowPublicUploads===true && {allowPublicUploads:true}),
        url: connection.url, connectionId, background: config.background, modelId, resolution: state.resolution||undefined };
    }
    const workflow = config.workflows.find(row => `comfy:${row.id}` === choice.id);
    return { ...workflow, ...choice, selectionRevision, workflowFolder:config.workflowFolder, url:workflow.url || COMFY_URL, background:config.background, resolution:state.resolution };
  }
  function workflowLibrary() {
    return {folder:config.workflowFolder, workflows:structuredClone(config.workflows)};
  }
  function removedSelection(choice, next, folderChanged = false) {
    if (!choice?.id.startsWith('comfy:') || choice.id === CUSTOM_WORKFLOW) return false;
    const id = choice.id.slice('comfy:'.length);
    return !next.some(row => row.id === id) || (folderChanged && config.workflows.some(row => row.id === id && row.path));
  }
  function withoutWorkflow({videoId,videoResolution}) {
    return {id:'off',...(videoId&&{videoId}),...(videoResolution!=null&&{videoResolution})};
  }
  function reconcileSelections(next, folderChanged = false) {
    if (removedSelection(lastSelection, next, folderChanged)) lastSelection = withoutWorkflow(lastSelection);
    for (const [sid, choice] of selections) {
      if (removedSelection(choice, next, folderChanged)) selections.set(sid, withoutWorkflow(choice));
      else if (folderChanged && choice.id === CUSTOM_WORKFLOW) selections.set(sid, {...choice, customEpoch:++nextCustomEpoch});
    }
  }
  function replaceSettings(next) {
    if (isDeepStrictEqual(config, next)) return false;
    reconcileSelections(next.workflows, config.workflowFolder !== next.workflowFolder);
    config = next;
    configRevision = randomUUID();
    return true;
  }
  // A local edit also triggers config-reload. Read after the writer finishes,
  // not when the event is emitted, so an older echo cannot roll back a save.
  function reload(read) {
    return serialize(async () => {
      const {lastSelection:choice, ...next} = validateConfig(read());
      // A legacy address hash cannot be looked up once the previous URL is lost.
      for (const old of config.connections) {
        const row = next.connections.find(c => c.id === old.id);
        if (!row || row.url === old.url) continue;
        const saved = await credential(old);
        if (saved?.legacy) {
          await ctx.credentials.modifyRecord(providerKey(old.id), async current => current ?? {kind:'grant',payload:{key:saved.key,origin:saved.origin}});
          await ctx.credentials.deleteRecord(legacyKey(old.id,old.url));
        }
      }
      lastSelection = choice;
      if (replaceSettings(next)) await onChange(config);
    });
  }
  // Workflow file changes and settings saves share the same queue.
  async function editWorkflows(folder, change) {
    const editor = ctx.get('configEditor');
    const entry = ctx.fiber.entry;
    if (!editor || entry === undefined) throw Error('Configuration cannot be saved in this profile.');
    let workflows;
    await editor.edit(entry, current => {
      const previous = {...config, ...current};
      if (previous.workflowFolder !== folder) throw Error('The ComfyUI workflow folder changed. Try again.');
      workflows = validateConfig({...previous, workflows:change(previous.workflows)}).workflows;
      if (new Set(workflows.map(row => row.id)).size !== workflows.length) throw Error('Duplicate Imagen workflow id.');
      const last = removedSelection(previous.lastSelection, workflows) ? withoutWorkflow(previous.lastSelection) : previous.lastSelection;
      return {...previous, workflows, ...(last && {lastSelection:last})};
    });
    reconcileSelections(workflows);
    config = {...config, workflows};
  }
  function mutateWorkflowLibrary(operation) {
    return serialize(async () => {
      const before = configRevision;
      try {
        return await operation({
          ...workflowLibrary(), editWorkflows,
          activateSavedWorkflow: (sessionId, workflowId, clearDraft) => commitWorkflowSelection(sessionId, `comfy:${workflowId}`, clearDraft),
          onFileChanged: () => { configRevision = randomUUID(); },
        });
      } finally {
        if (before !== configRevision) await onChange(config);
      }
    });
  }
  async function discover(url, apiKeyValue, id, useSavedKey, revision, protocol, auth, withCatalog=false) {
    const row = config.connections.find(item => item.id === id);
    const target = endpoint(url || row?.url);
    let key = typedKey(apiKeyValue);
    if (!key && row && useSavedKey !== false) {
      const saved = await credential(row);
      if (saved && saved.origin !== originOf(target) && !(useSavedKey === true && revision === configRevision)) {
        throw new ConfigRevisionConflict('Review the new provider address before fetching models.');
      }
      key = saved?.key;
    }
    return listModels(target, key, protocol||row?.protocol, auth||row?.auth, withCatalog);
  }
  function save(next) {
    return serialize(() => persistSettings(next));
  }
  async function persistSettings(next) {
    if (next?.configRevision !== configRevision) throw new ConfigRevisionConflict('Imagen settings changed. Reload settings before saving.');
    const clean = validateConfig(next);
    const editor = ctx.get('configEditor');
    const entry = ctx.fiber.entry;
    if (!editor || entry === undefined) throw Error('Configuration cannot be saved in this profile.');
    delete clean.lastSelection; // Settings forms do not own the composer's last choice.
    const folderChanged = config.workflowFolder !== clean.workflowFolder;
    const previous = new Map(config.connections.map(c => [c.id,c]));
    const undo = [];
    async function write(key, value) {
      const store = ctx.credentials;
      if (!store) throw Error('Credential storage is not available in this profile.');
      const prior = await store.readRecord(key);
      if (isDeepStrictEqual(prior,value)) return;
      const put = record => record ? store.modifyRecord(key,async () => record) : store.deleteRecord(key);
      await put(value);
      undo.push(() => put(prior));
    }
    try {
      for (const [index,row] of clean.connections.entries()) {
        const input = next.connections[index], old = previous.get(row.id);
        previous.delete(row.id);
        const key = typedKey(input.apiKey);
        if (!key && !input.clearKey && !input.useSavedKey && old?.url === row.url) continue;
        const saved = old && await credential(old);
        const value = key ?? (input.clearKey ? undefined : saved?.key);
        if (value || saved || input.clearKey) {
          await write(providerKey(row.id), value ? {kind:'grant',payload:{key:value,origin:originOf(row.url)}} : undefined);
          if (saved?.legacy) await write(legacyKey(old.id,old.url),undefined);
        }
      }
      for (const old of previous.values()) {
        const saved = await credential(old);
        if (saved) await write(saved.legacy ? legacyKey(old.id,old.url) : providerKey(old.id),undefined);
      }
      await editor.edit(entry, current => {
        const last = removedSelection(current?.lastSelection, clean.workflows, folderChanged) ? withoutWorkflow(current.lastSelection) : current?.lastSelection;
        return {...clean, ...(last && {lastSelection:last})};
      });
    } catch (error) {
      for (const restore of undo.reverse()) await restore();
      throw error;
    }
    const changed = replaceSettings(clean);
    if (!changed && undo.length) configRevision = randomUUID();
    if (changed || next.configRevision !== configRevision) await onChange(config);
    return publicConfig();
  }
  function connectionAuth(id,url) {
    const row=config.connections.find(row=>row.id===id && row.url===url);
    if (!row) throw Error('The original provider connection is no longer available.');
    return row.auth || 'bearer';
  }
  return {publicConfig, reload, getSelection, selection, setSelection, activateWorkflow, discover, save, workflowLibrary, mutateWorkflowLibrary, getApiKey:apiKey,connectionAuth};
}
