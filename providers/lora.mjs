// Inspect saved canvas data without object_info or a running ComfyUI instance.
const unknown = Symbol('unresolved');
const requireKnown = condition => { if (!condition) throw unknown; };
const labelOf = port => port.label || port.name;

function byId(items) {
  const map = new Map();
  for (const item of items) {
    requireKnown(item.id != null && !map.has(item.id));
    map.set(item.id, item);
  }
  return map;
}

// Return a single writable, public trigger on an active SaveImage path. apply()
// edits only the supplied in-memory canvas. Call with a fresh canvas per job.
export function activeTrigger(canvas) {
  try {
    const definitions = byId(canvas.definitions?.subgraphs ?? []);
    const candidates = new Set();
    const verified = new Set();
    const sources = new WeakMap();
    let steps = 0;
    function scope(data, parent, owner, ancestors) {
      const nodes = byId(data.nodes);
      const links = byId(data.links.map(link => Array.isArray(link)
        ? {id:link[0], origin_id:link[1], origin_slot:link[2], target_id:link[3], target_slot:link[4]} : link));
      const cache = new Map(), children = new Map(), ports = new Map();
      function follow(id, target, slot) {
        const link = links.get(id);
        requireKnown(link && link.target_id === target && link.target_slot === slot);
        if (parent && link.origin_id === data.inputNode.id) return publicInput(link.origin_slot);
        return output(link.origin_id, link.origin_slot);
      }
      function publicInput(slot) {
        if (ports.has(slot)) return ports.get(slot);
        const field = data.inputs[slot];
        const matches = owner.inputs.filter(port => port.name === field.name);
        requireKnown(matches.length === 1);
        const port = matches[0], index = owner.inputs.indexOf(port);
        let result;
        if (port.link != null) result = parent.follow(port.link, owner.id, index);
        else {
          const widgets = owner.inputs.filter(port => port.widget);
          const widget = widgets.indexOf(port);
          requireKnown(widget >= 0 && widgets.length === owner.widgets_values?.length);
          result = {value:owner.widgets_values[widget]};
          if (parent.root) result.write = value => { owner.widgets_values[widget] = value; };
        }
        ports.set(slot, result);
        if (parent.root && labelOf(field) === 'lora_trigger_word') {
          requireKnown(typeof result?.value === 'string' && result.write);
          const gates = data.inputs.filter(p => labelOf(p) === 'enable_lora');
          requireKnown(gates.length === 1 && data.inputs.filter(p => labelOf(p) === 'lora_trigger_word').length === 1);
          const gate = publicInput(data.inputs.indexOf(gates[0]));
          requireKnown(typeof gate?.value === 'boolean');
          if (gate.value) {
            const candidate = {result,gate};
            candidates.add(candidate);
            sources.set(result,new Set([candidate]));
          }
        }
        return result;
      }
      function output(id, slot) {
        const key = `${id}/${slot}`;
        if (cache.has(key)) {
          requireKnown(cache.get(key) !== unknown);
          return cache.get(key);
        }
        requireKnown(++steps < 50000);
        cache.set(key, unknown);
        const node = nodes.get(id);
        requireKnown(node && node.mode !== 2 && node.mode !== 4 && node.outputs?.[slot]);
        const inputs = node.inputs || [];
        const input = name => {
          const i = inputs.findIndex(p => p.name === name);
          requireKnown(i >= 0 && inputs[i].link != null);
          return follow(inputs[i].link, id, i);
        };
        const def = definitions.get(node.type);
        let result;
        if (def) {
          requireKnown(!ancestors.includes(def.id) && ancestors.length < 32);
          if (!children.has(id)) children.set(id,scope(def, api, node, [...ancestors,def.id]));
          const port = def.outputs[slot];
          requireKnown(port?.linkIds?.length === 1);
          result = children.get(id).follow(port.linkIds[0], def.outputNode.id, slot);
        } else if (node.type === 'ComfySwitchNode') {
          const gate = input('switch');
          requireKnown(typeof gate?.value === 'boolean');
          result = input(gate.value ? 'on_true' : 'on_false');
          for (const candidate of sources.get(result) || []) {
            if (gate === candidate.gate) verified.add(candidate);
          }
        } else if (node.type === 'PrimitiveBoolean' || node.type === 'PrimitiveNode') {
          const port = inputs.find(p => p.name === 'value');
          result = port?.link != null ? input('value') : {value:node.widgets_values?.[0]};
        } else if (node.type === 'Reroute') {
          result = follow(inputs[0].link,id,0);
        } else {
          requireKnown(!/switch|bypass/i.test(node.type));
          result = {};
          const dependencies = new Set();
          for (const [i,p] of inputs.entries()) {
            if (p.link == null) continue;
            const upstream = follow(p.link,id,i);
            for (const candidate of sources.get(upstream) || []) dependencies.add(candidate);
          }
          sources.set(result,dependencies);
        }
        cache.set(key,result);
        return result;
      }
      const api = {follow, root:!parent};
      return api;
    }
    const root = scope(canvas,null,null,[]);
    for (const node of canvas.nodes) {
      if (node.type !== 'SaveImage' || node.mode === 2 || node.mode === 4) continue;
      const i = node.inputs.findIndex(p => p.name === 'images');
      root.follow(node.inputs[i].link,node.id,i);
    }
    if (candidates.size !== 1) return null;
    const [candidate] = candidates;
    if (!verified.has(candidate)) return null;
    const {result} = candidate;
    return {apply(value) {
      if (typeof value !== 'string') throw TypeError('LoRA trigger must be a string.');
      result.write(value);
    }};
  } catch { return null; }
}
