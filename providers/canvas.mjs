// Compile a saved LiteGraph canvas using the node definitions of its running ComfyUI.
// All conversion is local: discovery never submits the resulting graph.
const controls = new Set(['fixed', 'increment', 'decrement', 'randomize']);
const notes = new Set(['Note', 'MarkdownNote']);
const simpleWidgets = new Set(['INT', 'FLOAT', 'BOOLEAN', 'STRING', 'COMBO', 'COMFY_DYNAMICCOMBO_V3']);
const fail = message => { throw new Error(`ComfyUI workflow: ${message}`); };
const isLink = value => Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && Number.isInteger(value[1]);

function indexed(items, key, description) {
  const result = new Map();
  for (const item of items || []) {
    const id = String(item[key]);
    if (result.has(id)) fail(`duplicate ${description} ${id}`);
    result.set(id, item);
  }
  return result;
}

function orderedInputs(schema, order = {}) {
  return ['required', 'optional'].flatMap(group => {
    const fields = schema?.[group] || {};
    return (order[group] || Object.keys(fields)).map(key => [key, fields[key], group === 'required']);
  });
}

function decodeNode(node, info, getLink) {
  const inputs = Object.create(null);
  const values = node.widgets_values || [];
  const ports = indexed(node.inputs, 'name', 'input');
  let position = 0;
  function decode(name, spec, required) {
    const port = ports.get(name);
    const [type, options = {}] = spec;
    const widget = port?.widget || (!options.forceInput && !options.rawLink && (Array.isArray(type) || simpleWidgets.has(type)));
    let value;
    if (widget) {
      value = Array.isArray(values) ? values[position++] : values[name];
      // The frontend serializes a seed control as an extra widget with no server input.
      if (Array.isArray(values) && (options.control_after_generate || /^(seed|noise_seed)$/.test(name)) && controls.has(values[position])) position++;
      value ??= options.default;
    }
    if (port?.link != null) value = getLink(port.link, node.id, node.inputs.indexOf(port));
    if (value === undefined) {
      if (required) fail(`${node.type} #${node.id} has no value for ${name}`);
      return;
    }
    inputs[name] = value;
    if (type === 'COMFY_DYNAMICCOMBO_V3') {
      const branch = options.options?.find(option => option.key === value);
      if (!branch) fail(`unknown dynamic option for ${node.type}.${name}`);
      for (const [nested, field, needed] of orderedInputs(branch.inputs)) decode(`${name}.${nested}`, field, needed);
    }
  }
  for (const [name, spec, required] of orderedInputs(info.input, info.input_order)) decode(name, spec, required);
  if (Array.isArray(values) && position < values.length) {
    // LoadImage's upload button may serialize its frontend-only label.
    const rest = values.slice(position);
    if (!(node.type === 'LoadImage' && rest.length === 1 && ['image', 'upload'].includes(rest[0]))) fail(`unmapped widgets on ${node.type} #${node.id}`);
  }
  for (const port of ports.values()) if (port.link != null && !Object.hasOwn(inputs, port.name)) fail(`unmapped link ${node.type}.${port.name}`);
  return inputs;
}

function flatten(canvas, objectInfo) {
  const definitions = indexed(canvas.definitions?.subgraphs, 'id', 'subgraph definition');
  const graph = Object.create(null);
  const active = new Set();
  function scope(data, prefix = '', parentInput, ancestors = []) {
    const nodes = indexed(data.nodes, 'id', 'node');
    const links = indexed((data.links || []).map(link => Array.isArray(link)
      ? { id: link[0], origin_id: link[1], origin_slot: link[2], target_id: link[3], target_slot: link[4] } : link), 'id', 'link');
    const children = new Map();
    function follow(linkId, targetId, targetSlot) {
      const link = links.get(String(linkId));
      if (!link || String(link.target_id) !== String(targetId) || link.target_slot !== targetSlot) fail(`broken link ${linkId}`);
      if (parentInput && link.origin_id === data.inputNode.id) return parentInput(link.origin_slot);
      return output(link.origin_id, link.origin_slot);
    }
    function child(node, definition) {
      if (children.has(node.id)) return children.get(node.id);
      if (ancestors.includes(definition.id) || ancestors.length >= 32) fail(`recursive subgraph ${definition.name}`);
      const widgets = (node.inputs || []).filter(port => port.widget);
      const portValue = slot => {
        const name = definition.inputs?.[slot]?.name;
        const index = node.inputs?.findIndex(port => port.name === name) ?? -1;
        if (index < 0) fail(`missing input ${name} on subgraph #${node.id}`);
        const port = node.inputs[index];
        if (port.link != null) return follow(port.link, node.id, index);
        const value = node.widgets_values?.[widgets.indexOf(port)];
        if (value === undefined) fail(`missing subgraph widget ${name} on #${node.id}`);
        return value;
      };
      if (widgets.length !== (node.widgets_values?.length || 0)) fail(`unmapped widgets on subgraph #${node.id}`);
      const result = scope(definition, `${prefix}${node.id}_`, portValue, [...ancestors, definition.id]);
      children.set(node.id, result);
      return result;
    }
    function output(id, slot) {
      const node = nodes.get(String(id));
      if (!node || node.mode === 2 || node.mode === 4) fail(`missing, muted or bypassed node #${id} in the output path`);
      const key = `${prefix}${id}`;
      if (!/^\d+(?:_\d+)*$/.test(key)) fail(`unsupported node ID ${id}`);
      if (active.has(key)) fail(`cycle at node #${key}`);
      active.add(key);
      try {
        if (node.type === 'Reroute') return follow(node.inputs[0].link, id, 0);
        if (node.type === 'PrimitiveNode') {
          const value = node.widgets_values?.[0];
          if (value === undefined) fail(`missing primitive value on #${key}`);
          return value;
        }
        const definition = definitions.get(node.type);
        if (definition) {
          const port = definition.outputs?.[slot];
          if (port?.linkIds?.length !== 1) fail(`ambiguous subgraph output #${key}:${slot}`);
          return child(node, definition).follow(port.linkIds[0], definition.outputNode.id, slot);
        }
        const info = Object.hasOwn(objectInfo, node.type) && objectInfo[node.type];
        if (!info) fail(`unknown node ${node.type} #${key}; check installed nodes`);
        if (!graph[key]) {
          const inputs = decodeNode(node, info, follow);
          graph[key] = { class_type: node.type, inputs, _meta: { title: node.title || info.display_name || node.type } };
        }
        return [key, slot];
      } finally { active.delete(key); }
    }
    function compileOutputs() {
      for (const node of nodes.values()) {
        if (node.mode === 2 || node.mode === 4 || notes.has(node.type)) continue;
        const definition = definitions.get(node.type);
        if (definition) child(node, definition).compileOutputs();
        else if (objectInfo[node.type]?.output_node || node.type === 'SaveImage') output(node.id, 0);
      }
    }
    return { follow, compileOutputs };
  }
  scope(canvas).compileOutputs();
  return graph;
}

function inferBindings(graph, objectInfo) {
  const nodes = Object.entries(graph);
  const roots = nodes.filter(([, node]) => node.class_type === 'SaveImage' || (objectInfo[node.class_type]?.output_node && Object.hasOwn(node.inputs, 'images')));
  if (!roots.length) fail('no image output node found');
  function upstream(ids) {
    const found = new Set();
    const stack = [...ids];
    while (stack.length) {
      const id = stack.pop();
      if (!found.has(id)) {
        found.add(id);
        for (const value of Object.values(graph[id].inputs)) if (isLink(value)) stack.push(value[0]);
      }
    }
    return found;
  }
  const reachable = upstream(roots.map(([id]) => id));
  const entries = nodes.filter(([id]) => reachable.has(id));
  const positive = entries.flatMap(([, n]) => isLink(n.inputs.positive) ? [n.inputs.positive[0]] : []);
  const positivePath = positive.length ? upstream(positive) : reachable;
  const named = [], direct = [], encoded = [], dimensions = [], seeds = [], images = [];
  for (const [id, node] of entries) {
    const {inputs, class_type:type} = node;
    const title = node._meta.title;
    if (positivePath.has(id) && !/negative|system|style|trigger|负向|系统|风格/i.test(title)) {
      const namedNode = /(?:user|positive)[\s_-]*prompt|正向提示词|用户提示词/i.test(title);
      for (const [key, value] of Object.entries(inputs)) {
        if (typeof value !== 'string') continue;
        const slot = `${id}.${key}`;
        if (namedNode && /^(?:prompt|text|value|positive_prompt)$/.test(key)) named.push(slot);
        else if (/^(?:positive_prompt|positive|prompt)$/.test(key)) direct.push(slot);
        else if (positive.length && /^CLIPTextEncode/.test(type) && key === 'text') encoded.push(slot);
      }
    }
    if ('width' in inputs && 'height' in inputs) dimensions.push([id, inputs]);
    if (/sampler|randomnoise/i.test(type) && typeof (inputs.seed ?? inputs.noise_seed) === 'number') seeds.push(`${id}.${'seed' in inputs ? 'seed' : 'noise_seed'}`);
    if (type === 'LoadImage' && typeof inputs.image === 'string') images.push(`${id}.image`);
  }
  const prompts = named.length ? named : direct.length ? direct : encoded;
  if (prompts.length !== 1) fail(`expected one identifiable positive prompt; found ${prompts.length}${prompts.length ? ` (${prompts.join(', ')})` : ''}`);
  const bindings = { prompt: prompts[0], images };
  if (seeds.length === 1) bindings.seed = seeds[0];
  const candidates = new Map();
  for (const [id, {width, height}] of dimensions) {
    if (typeof width === 'number' && typeof height === 'number') {
      candidates.set(id, {width:`${id}.width`, height:`${id}.height`});
    } else if (isLink(width) && isLink(height) && width[0] === height[0]) {
      const key = width[0], selector = graph[key];
      if (typeof selector.inputs.aspect_ratio !== 'string' || typeof selector.inputs.megapixels !== 'number') continue;
      const info = objectInfo[selector.class_type];
      const outputs = info.output_name || [];
      if ((outputs.length && (!/^width$/i.test(outputs[width[1]]) || !/^height$/i.test(outputs[height[1]]))) || width[1] === height[1]) fail(`unexpected resolution selector outputs on #${key}`);
      const spec = info.input.required?.aspect_ratio || info.input.optional?.aspect_ratio;
      const labels = Array.isArray(spec?.[0]) ? spec[0] : spec?.[1]?.options;
      if (!Array.isArray(labels)) fail(`unknown ratio choices for #${key}`);
      const ratioValues = {};
      for (const label of labels) {
        const ratio = /^(\d+:\d+)(?:\s|$)/.exec(label)?.[1];
        if (ratio && Object.hasOwn(ratioValues, ratio)) fail(`ambiguous label for ratio ${ratio}`);
        if (ratio) ratioValues[ratio] = label;
      }
      if (!Object.keys(ratioValues).length) fail(`no identifiable ratio labels on #${key}`);
      candidates.set(key, {ratio:`${key}.aspect_ratio`, megapixels:`${key}.megapixels`, ratioValues});
    }
  }
  if (candidates.size > 1) fail('ambiguous resolution controls in the image path');
  return Object.assign(bindings, ...candidates.values());
}

export function compileCanvas(canvas, objectInfo) {
  if (!Array.isArray(canvas?.nodes) || !objectInfo || typeof objectInfo !== 'object') fail('expected a saved canvas and object_info');
  const graph = flatten(canvas, objectInfo);
  return { graph, bindings: inferBindings(graph, objectInfo) };
}
