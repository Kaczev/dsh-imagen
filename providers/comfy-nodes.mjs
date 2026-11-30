import { endpoint } from './generate.mjs';

const CATALOG_BYTES = 16 * 1024 * 1024;
const CATALOG_TTL_MS = 15_000;
const MAX_MATCHES = 12;
const MAX_OPTIONS = 40;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const normalize = value => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const compact = value => normalize(value).replaceAll(' ', '');
const stopWords = new Set(['a', 'an', 'for', 'find', 'get', 'me', 'node', 'nodes', 'show', 'the', 'to']);

async function readCatalog(base, signal) {
  const timeout = AbortSignal.timeout(8_000);
  const lookupSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetch(`${base}/object_info`, { redirect:'error', signal:lookupSignal });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    if (!response.body) throw Error('missing response body');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > CATALOG_BYTES) throw Error('node catalog exceeds the size limit');
      chunks.push(chunk);
    }
    const catalog = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
    if (!record(catalog)) throw Error('invalid node catalog');
    return Object.entries(catalog).filter(([, node]) => record(node) && record(node.input) && Array.isArray(node.output));
  } catch (error) {
    signal?.throwIfAborted();
    throw Error(`Could not read ComfyUI node definitions: ${error.message}.`, {cause:error});
  }
}

function nodeSummary([classType, node]) {
  return {class_type:classType, display_name:node.display_name || classType, category:node.category || ''};
}

function nodeDetails(entry, optionFilter = '') {
  const [, node] = entry;
  let hasMoreOptions = false;
  let optionBudget = 160;
  function describeInputs(inputs) {
    return Object.fromEntries(Object.entries(inputs ?? {}).flatMap(([name, spec]) => {
      if (!Array.isArray(spec)) return [];
      const [declaredType, config] = spec;
      const options = Array.isArray(declaredType) ? declaredType : Array.isArray(config?.options) ? config.options : undefined;
      const input = {type:Array.isArray(declaredType) ? 'COMBO' : declaredType};
      for (const key of ['default', 'min', 'max', 'step', 'forceInput', 'defaultInput', 'multiselect']) {
        if (config && Object.hasOwn(config, key)) input[key] = config[key];
      }
      if (typeof config?.tooltip === 'string' && config.tooltip) input.tooltip = config.tooltip.slice(0, 500);
      if (options) {
        const matches = optionFilter ? options.filter(value => compact(value).includes(optionFilter)) : options;
        const limit = Math.min(MAX_OPTIONS, optionBudget);
        input.options = matches.slice(0, limit);
        optionBudget -= input.options.length;
        if (matches.length > limit) hasMoreOptions = true;
        if (input.options.length < options.length) input.option_count = options.length;
      }
      return [[name, input]];
    }));
  }
  const required = describeInputs(node.input.required);
  const optional = describeInputs(node.input.optional);
  return {
    node:{
      ...nodeSummary(entry),
      ...(node.description && {description:node.description.slice(0, 1200)}),
      inputs:{required, optional},
      outputs:node.output.map((type, index) => ({index, name:node.output_name?.[index] ?? type, type})),
      output_node:node.output_node === true,
    },
    ...(hasMoreOptions && {hint:'Append part of an option value after the node class name to narrow the dropdown values.'}),
  };
}

function matchScore([classType, node], phrase, words) {
  const names = [compact(classType), compact(node.display_name)];
  if (names.includes(phrase)) return 4;
  if (names.some(name => name.startsWith(phrase))) return 3;
  const aliases = (Array.isArray(node.search_aliases) ? node.search_aliases : []).map(compact);
  if (aliases.includes(phrase)) return 3;
  const fields = [...names, ...aliases, compact(node.category)];
  const count = words.filter(word => fields.some(field => field.includes(word))).length;
  if (count && count === words.length) return 2;
  return count ? 1 : 0;
}

export function createComfyNodeLookup() {
  const catalogs = new Map();
  return async (url, query, signal) => {
    if (typeof query !== 'string' || !query.trim() || query.length > 240) throw Error('Enter a node search of 1–240 characters.');
    signal?.throwIfAborted();
    const base = endpoint(url);
    const cached = catalogs.get(base);
    let entries = cached?.expires > Date.now() ? cached.entries : undefined;
    if (!entries) {
      entries = await readCatalog(base, signal);
      catalogs.delete(base);
      catalogs.set(base, {entries, expires:Date.now() + CATALOG_TTL_MS});
      if (catalogs.size > 4) catalogs.delete(catalogs.keys().next().value);
    }
    signal?.throwIfAborted();
    const text = query.trim().toLowerCase();
    const exact = entries.find(([classType]) => classType.toLowerCase() === text);
    if (exact) return nodeDetails(exact);
    // An exact class followed by text filters its dropdown options using the same query field.
    const optionNode = entries.reduce((best, entry) => {
      const classType = entry[0].toLowerCase();
      return text.startsWith(`${classType} `) && classType.length > (best?.[0].length ?? 0) ? entry : best;
    }, undefined);
    if (optionNode) return nodeDetails(optionNode, compact(text.slice(optionNode[0].length)));
    const phrase = compact(text);
    const terms = normalize(text).split(' ').filter(Boolean);
    const keywords = terms.filter(word => !stopWords.has(word));
    const results = entries.map(entry => ({entry, score:matchScore(entry, phrase, keywords.length ? keywords : terms)}))
      .filter(result => result.score > 0).sort((a, b) => b.score - a.score || a.entry[0].localeCompare(b.entry[0]));
    if (!results.length) return {matches:[], hint:'Search using a node class, display name, category, or a shorter keyword.'};
    const topScore = results[0].score;
    const matches = results.filter(result => result.score === topScore);
    if (topScore >= 2 && matches.length === 1) return nodeDetails(matches[0].entry);
    return {matches:matches.slice(0, MAX_MATCHES).map(({entry}) => nodeSummary(entry)), match_count:matches.length};
  };
}
