import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import Schema from '@deepseek-ai/schemastery';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { endpoint, listModels } from '../providers/generate.mjs';

import { workflowId, validPath } from './workflows.mjs';
const presetRatios = ['1:1','4:3','3:4','3:2','2:3','16:9','9:16','21:9'];
const CREDENTIAL_SCOPE = 'dsh-imagen';
export const Config = Schema.object({
  connections: Schema.array(Schema.object({
    id: Schema.string().pattern(/^[a-z0-9][a-z0-9-]{0,63}$/),
    name: Schema.string(), url: Schema.string(),
    models: Schema.array(Schema.object({
      id: Schema.string(), name: Schema.string(),
      resolutions: Schema.array(Schema.string()), ratios: Schema.array(Schema.string()),
      supportsImages: Schema.boolean().default(false), resolutionEnabled: Schema.boolean().default(true),
    })),
  })).default([]),
  workflowFolder: Schema.string().default(''),
  configured: Schema.boolean().default(false),
  workflows: Schema.array(Schema.object({
    id: Schema.string().pattern(/^[a-z0-9][a-z0-9-]{0,63}$/), name: Schema.string(), url: Schema.string(),
    supportsImages: Schema.boolean(), resolutionEnabled: Schema.boolean().default(true),
    path: Schema.string(), resolutions: Schema.array(Schema.string()),
    graph: Schema.object({}).loose(), bindings: Schema.object({}).loose(), sizes: Schema.object({}).loose(),
    krea: Schema.boolean().default(false),
  })).default([]),
  kreaEnabled: Schema.boolean().default(false),
  background: Schema.boolean().default(false),
}).volatile();

export function defaults(config = {}) {
  return {
    configured: config.configured === true,
    workflowFolder: config.workflowFolder || '',
    connections: Array.isArray(config.connections) ? config.connections : [],
    workflows: Array.isArray(config.workflows) ? config.workflows : [],
    kreaEnabled: config.kreaEnabled === true,
    background: config.background === true,
  };
}

export function validateConfig(input) {
  if (!input || typeof input !== 'object') throw Error('Expected an Imagen configuration object.');
  const connections = (input.connections || []).map((item) => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id || '') || typeof item.name !== 'string') throw Error('Each API connection needs a valid id and name.');
    const url = endpoint(item.url);
    const models = (item.models || []).map(model => {
      if (typeof model.id !== 'string' || !model.id.trim()) throw Error('Every model needs an id.');
      const resolutions = [...new Set((model.resolutions || ['1K']).filter(x => ['1K', '2K', '4K'].includes(x)))];
      const ratios = [...presetRatios];
      if (!resolutions.length || !ratios.length) throw Error(`Model ${model.id} needs at least one resolution and aspect ratio.`);
      return { id: model.id, name: String(model.name || model.id), resolutions, ratios, resolutionEnabled: model.resolutionEnabled !== false, supportsImages: model.supportsImages === true };
    });
    return { id: item.id, name: item.name, url, models };
  });
  const workflows = (input.workflows || []).map(item => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id || '') || typeof item.name !== 'string') throw Error('Each workflow needs a valid id and name.');
    if (item.path) {
      if (!input.workflowFolder || !validPath(item.path) || item.id !== workflowId(item.path)) throw Error('Invalid saved workflow source.');
      const resolutions = [...new Set(item.resolutions || ['1K'])];
      if (!resolutions.length || resolutions.some(t => !['1K','2K','4K'].includes(t))) throw Error('Select a supported workflow resolution.');
      return {id:item.id, name:item.name, path:item.path, resolutions, resolutionEnabled:item.resolutionEnabled !== false, supportsImages:false};
    }
    const url = endpoint(item.url);
    const graph = typeof item.graph === 'string' ? JSON.parse(item.graph) : item.graph;
    if (!graph || typeof graph !== 'object' || Array.isArray(graph)) throw Error(`Workflow ${item.name} needs a prompt graph object.`);
    if (!item.bindings || !item.sizes || typeof item.sizes !== 'object') throw Error(`Workflow ${item.name} needs bindings and sizes.`);
    const resolutions = Object.keys(item.sizes).filter(tier => ['1K', '2K', '4K'].includes(tier) && item.sizes[tier] && typeof item.sizes[tier] === 'object');
    if (!resolutions.length) throw Error(`Workflow ${item.name} needs at least one supported resolution.`);
    for (const [tier, ratios] of Object.entries(item.sizes)) {
      if (!['1K', '2K', '4K'].includes(tier)) continue;
      for (const [ratio, size] of Object.entries(ratios)) {
        if (!/^\d+:\d+$/.test(ratio) || !Array.isArray(size) || size.length !== 2 || size.some(n => !Number.isInteger(n) || n < 64 || n > 8192)) throw Error(`Invalid ${tier} size ${ratio} in ${item.name}.`);
      }
    }
    const enabled = [...new Set(item.resolutions ?? resolutions)];
    if (!enabled.length || enabled.some(tier => !['1K','2K','4K'].includes(tier))) throw Error('Select a supported workflow resolution.');
    const sizes = {...item.sizes};
    for (const tier of enabled) {
      if (sizes[tier]) continue;
      const base = resolutions[0];
      const scale = parseInt(tier) / parseInt(base);
      sizes[tier] = Object.fromEntries(Object.entries(sizes[base]).map(([ratio, size]) => [ratio, size.map(value => Math.max(8, Math.round(value * scale / 8) * 8))]));
      if (Object.values(sizes[tier]).flat().some(value => value > 8192)) throw Error(`Workflow ${item.name} exceeds the supported image size at ${tier}.`);
    }
    return { id: item.id, name: item.name, url, graph, bindings: item.bindings, sizes, resolutions:enabled, resolutionEnabled:item.resolutionEnabled !== false, supportsImages:item.supportsImages !== false && Boolean(item.bindings.images?.length), krea: item.krea === true };
  });
  return { connections, workflows, configured:true, workflowFolder:String(input.workflowFolder || '').trim(), kreaEnabled: input.kreaEnabled === true, background: input.background === true };
}

export function createConfiguration(ctx, config, onSave = async () => {}) {
  const keyFor = (id, url) => credentialKey(CREDENTIAL_SCOPE, `endpoint-${createHash("sha256").update(JSON.stringify([id, endpoint(url)])).digest("hex")}`);
  async function apiKey(id, url) {
    const record = await ctx.credentials?.readRecord(keyFor(id, url));
    return record?.kind === 'api-key' ? record.key : undefined;
  }
  async function publicConfig() {
    const saved = defaults(config);
    return {
      ...saved,
      connections: await Promise.all(saved.connections.map(async row => ({ ...row, hasKey: Boolean(await apiKey(row.id, row.url)) }))),
    };
  }
  function selection(sessionId) {
    const current = selections.get(String(sessionId)) || {};
    const options = [];
    for (const connection of config.connections) for (const model of connection.models) options.push({ id: `api:${connection.id}:${model.id}`, name: model.name || model.id, providerName: connection.name, resolutionEnabled: model.resolutionEnabled !== false, kind: 'api', resolutions: model.resolutions, ratios: model.ratios, supportsImages: model.supportsImages });
    for (const workflow of config.workflows) options.push({ id: `comfy:${workflow.id}`, name: workflow.name, providerName: 'ComfyUI', resolutionEnabled: workflow.resolutionEnabled !== false, kind: 'comfy', resolutions: workflow.resolutions?.length ? workflow.resolutions : Object.keys(workflow.sizes || {}), ratios: workflow.path ? presetRatios : [...new Set(Object.values(workflow.sizes || {}).flatMap(Object.keys))], supportsImages: workflow.supportsImages !== false && (workflow.bindings?.images || []).length > 0 });
    if (current.id === 'off') return { id: 'off', resolution: '', options };
    const active = options.find(option => option.id === current.id) || options[0];
    return { id: active?.id || '', resolution: active ? (active.resolutionEnabled && active.resolutions.includes(current.resolution) ? current.resolution : active.resolutions[0]) : '', options };
  }
  const selections = new Map();
  async function setSelection(sessionId, id, resolution) {
    if (id === 'off') {
      selections.set(String(sessionId), { id, resolution: '' });
      return selection(sessionId);
    }
    const { options } = await selection(sessionId);
    const active = options.find(option => option.id === id);
    if (!active) throw Error('Unknown Imagen model or workflow.');
    if (!active.resolutionEnabled) resolution = active.resolutions[0];
    if (!active.resolutions.includes(resolution)) throw Error('Unsupported resolution for this model or workflow.');
    selections.set(String(sessionId), { id, resolution });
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
    await editor.edit(entry, () => clean);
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

export async function loadKreaGraph() {
  return JSON.parse(await readFile(new URL('../providers/krea.json', import.meta.url), 'utf8'));
}
