import { createHash } from 'node:crypto';
import Schema from '@deepseek-ai/schemastery';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { endpoint, listModels } from '../providers/generate.mjs';

import { workflowId, validPath } from './workflows.mjs';
const presetRatios = ['1:1','4:3','3:4','3:2','2:3','16:9','9:16','21:9'];
const CREDENTIAL_SCOPE = 'dsh-imagen';
const presetSchema = Schema.array(Schema.number().min(1).step(1));
const outputTypes = ['image', 'gif'];

function presets({resolutions = [1024]}) {
  if (!Array.isArray(resolutions) || !resolutions.length) throw Error('Enter at least one resolution preset.');
  if (resolutions.some(n => !Number.isSafeInteger(n) || n <= 0)) throw Error('Resolution presets must be positive whole pixel counts.');
  if (new Set(resolutions).size !== resolutions.length) throw Error('Each resolution preset must be unique.');
  return [...resolutions];
}

export const Config = Schema.object({
  connections: Schema.array(Schema.object({
    id: Schema.string().pattern(/^[a-z0-9][a-z0-9-]{0,63}$/),
    name: Schema.string(), url: Schema.string(),
    models: Schema.array(Schema.object({
      id: Schema.string(), name: Schema.string(),
      resolutions: presetSchema, ratios: Schema.array(Schema.string()),
      supportsImages: Schema.boolean().default(false), resolutionEnabled: Schema.boolean().default(true),
      outputTypes: Schema.array(Schema.union(outputTypes)).default(['image']),
    })),
  })).default([]),
  workflowFolder: Schema.string().default(''),
  workflows: Schema.array(Schema.object({
    id: Schema.string().pattern(/^[a-z0-9][a-z0-9-]{0,63}$/), name: Schema.string(), url: Schema.string(),
    supportsImages: Schema.boolean(), resolutionEnabled: Schema.boolean().default(true),
    path: Schema.string(), resolutions: presetSchema,
    graph: Schema.object({}).loose(), bindings: Schema.object({}).loose(),
  })).default([]),
  lastSelection: Schema.object({ id: Schema.string(), resolution: Schema.number() }),
  kreaEnabled: Schema.boolean().default(false),
  background: Schema.boolean().default(false),
}).volatile();

export function validateConfig(input) {
  if (!input || typeof input !== 'object') throw Error('Expected an Imagen configuration object.');
  const connections = (input.connections || []).map((item) => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id || '') || typeof item.name !== 'string') throw Error('Each API connection needs a valid id and name.');
    const url = endpoint(item.url);
    const modelIds = new Set();
    const models = (item.models || []).map(model => {
      const id = typeof model.id === 'string' ? model.id.trim() : '';
      if (!id) throw Error('Every model needs an id.');
      if (modelIds.has(id)) throw Error(`Duplicate model id: ${id}`);
      modelIds.add(id);
      const resolutions = presets(model);
      const ratios = [...presetRatios];
      const outputs = model.outputTypes === undefined ? ['image'] : model.outputTypes;
      if (!Array.isArray(outputs) || !outputs.length || outputs.some(type => !outputTypes.includes(type)) || new Set(outputs).size !== outputs.length) {
        throw Error('Select at least one distinct output type (image or GIF).');
      }
      return { id, name: String(model.name || id), resolutions, ratios, outputTypes: outputTypes.filter(type => outputs.includes(type)), resolutionEnabled: model.resolutionEnabled !== false, supportsImages: model.supportsImages === true };
    });
    return { id: item.id, name: item.name, url, models };
  });
  const workflows = (input.workflows || []).map(item => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id || '') || typeof item.name !== 'string') throw Error('Each workflow needs a valid id and name.');
    if (item.path) {
      if (!input.workflowFolder || !validPath(item.path) || item.id !== workflowId(item.path)) throw Error('Invalid saved workflow source.');
      const resolutions = presets(item);
      return {id:item.id, name:item.name, path:item.path, resolutions, resolutionEnabled:item.resolutionEnabled !== false, supportsImages:false};
    }
    const url = endpoint(item.url);
    const {graph, bindings} = item;
    if (!graph || typeof graph !== 'object' || Array.isArray(graph)) throw Error(`Workflow ${item.name} needs a prompt graph object.`);
    if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw Error(`Workflow ${item.name} needs a bindings object.`);
    return { id: item.id, name: item.name, url, graph, bindings, resolutions:presets(item), resolutionEnabled:item.resolutionEnabled !== false, supportsImages:item.supportsImages !== false && Boolean(bindings.images?.length) };
  });
  const choice = input.lastSelection;
  const lastSelection = typeof choice?.id === 'string' && choice.id
    ? { id: choice.id, ...(Number.isSafeInteger(choice.resolution) ? { resolution: choice.resolution } : {}) } : undefined;
  return { ...(lastSelection && { lastSelection }), connections, workflows, workflowFolder:String(input.workflowFolder || '').trim(), kreaEnabled: input.kreaEnabled === true, background: input.background === true };
}

export function createConfiguration(ctx, config, onSave = async () => {}) {
  const keyFor = (id, url) => credentialKey(CREDENTIAL_SCOPE, `endpoint-${createHash("sha256").update(JSON.stringify([id, endpoint(url)])).digest("hex")}`);
  async function apiKey(id, url) {
    const record = await ctx.credentials?.readRecord(keyFor(id, url));
    return record?.kind === 'api-key' ? record.key : undefined;
  }
  async function publicConfig() {
    const saved = structuredClone(config);
    return {
      ...saved,
      connections: await Promise.all(saved.connections.map(async row => {
        const key = await apiKey(row.id, row.url);
        let keyPreview = '';
        if (key) keyPreview = key.length > 12 ? `${key.slice(0, 8)}••••${key.slice(-4)}` : '••••';
        return { ...row, hasKey: Boolean(key), keyPreview };
      })),
    };
  }
  function selection(sessionId) {
    const key = String(sessionId);
    const current = selections.get(key) ?? lastSelection ?? {};
    const options = [];
    for (const connection of config.connections) for (const model of connection.models) options.push({ id: `api:${connection.id}:${model.id}`, name: model.name || model.id, providerName: connection.name, resolutionEnabled: model.resolutionEnabled !== false, kind: 'api', resolutions: model.resolutions, ratios: model.ratios, supportsImages: model.supportsImages, outputTypes: model.outputTypes });
    for (const workflow of config.workflows) options.push({ id: `comfy:${workflow.id}`, name: workflow.name, providerName: 'ComfyUI', resolutionEnabled: workflow.resolutionEnabled !== false, kind: 'comfy', resolutions: workflow.resolutions, ratios: [...presetRatios], supportsImages: workflow.supportsImages !== false && (workflow.bindings?.images || []).length > 0 });
    const active = current.id === 'off' ? undefined : options.find(option => option.id === current.id) || options[0];
    const id = active?.id ?? (current.id === 'off' ? 'off' : '');
    const resolution = active ? (active.resolutionEnabled && active.resolutions.includes(current.resolution) ? current.resolution : active.resolutions[0]) : '';
    if (!selections.has(key) && id) selections.set(key, { id, resolution });
    return { id, resolution, options };
  }
  const selections = new Map();
  let lastSelection = config.lastSelection;
  async function setSelection(sessionId, id, resolution) {
    let choice = { id };
    if (id !== 'off') {
      const active = selection(sessionId).options.find(option => option.id === id);
      if (!active) throw Error('Unknown Imagen model or workflow.');
      if (!active.resolutionEnabled) resolution = active.resolutions[0];
      if (!active.resolutions.includes(resolution)) throw Error('Unsupported resolution for this model or workflow.');
      choice.resolution = resolution;
    }
    const editor = ctx.get('configEditor');
    const entry = ctx.fiber.entry;
    if (!editor || entry === undefined) throw Error('Configuration cannot be saved in this profile.');
    await editor.edit(entry, current => ({ ...current, lastSelection: choice }));
    lastSelection = choice;
    selections.set(String(sessionId), choice);
    return selection(sessionId);
  }
  function getSelection(sessionId) {
    const state = selection(sessionId);
    const choice = state.options.find(option => option.id === state.id);
    if (!choice) return undefined;
    if (choice.kind === 'api') {
      const [, connectionId, ...modelParts] = choice.id.split(':');
      const connection = config.connections.find(row => row.id === connectionId);
      const modelId = modelParts.join(':');
      const model = connection.models.find(row => row.id === modelId);
      return { ...choice, url: connection.url, connectionId, background: config.background, modelId, resolution: state.resolution };
    }
    const workflow = config.workflows.find(row => `comfy:${row.id}` === choice.id);
    return { ...workflow, ...choice, workflowFolder:config.workflowFolder, url:workflow.url || 'http://127.0.0.1:8188', background: config.background, resolution: state.resolution };
  }
  async function discover(url, apiKeyValue, id) {
    const row = config.connections.find(item => item.id === id);
    const target = endpoint(url || row?.url);
    return listModels(target, apiKeyValue || (row && endpoint(row.url) === target ? await apiKey(id, target) : undefined));
  }
  async function save(next) {
    const clean = validateConfig(next);
    if (new Set(clean.connections.map(x => x.id)).size !== clean.connections.length || new Set(clean.workflows.map(x => x.id)).size !== clean.workflows.length) throw Error('Duplicate Imagen configuration id.');
    const previous = config.connections;
    for (const connection of clean.connections) {
      const rawKey = next.connections.find(row => row.id === connection.id)?.apiKey;
      if (typeof rawKey === 'string' && rawKey.length) {
        if (!ctx.credentials) throw Error('Credential storage is not available in this profile.');
        await ctx.credentials.modifyRecord(keyFor(connection.id, connection.url), async () => ({ kind: 'api-key', key: rawKey }));
      }
    }
    const editor = ctx.get('configEditor');
    const entry = ctx.fiber.entry;
    if (!editor || entry === undefined) throw Error('Configuration cannot be saved in this profile.');
    delete clean.lastSelection; // Settings forms do not own the composer's last choice.
    await editor.edit(entry, current => ({ ...clean, ...(current?.lastSelection && { lastSelection: current.lastSelection }) }));
    config = clean;
    for (const old of previous) {
      if (!clean.connections.some(row => row.id === old.id && row.url === old.url)) await ctx.credentials.deleteRecord(keyFor(old.id, old.url));
    }
    await onSave(clean);
    for (const [sessionId, selected] of selections) {
      const candidate = await selection(sessionId);
      if (selected.id !== 'off' && !candidate.options.some(option => option.id === selected.id)) selections.delete(sessionId);
    }
    return publicConfig();
  }
  return { publicConfig, getSelection, selection, setSelection, discover, save, getApiKey: apiKey };
}
