// The log contains the rendered skill receipt and the next admitted tool list.
// A transcript mention, a parent session or a skill call alone cannot unlock tools.
const tools = new Map([['imagen', 'imagen_task'], ['imagen-workflow', 'imagen_workflow']]);

export function readActivations(events, owns) {
  const calls = new Map(), receipts = new Map(), records = new Map();
  for (const {seq, type, data} of events) {
    if (!owns(seq) || !data) continue;
    if (type === 'tool/call' && data.name === 'skill' && data.callId) {
      let args;
      try { args = JSON.parse(data.arguments); } catch { continue; }
      if (tools.has(args?.name)) calls.set(data.callId, args.name);
    } else if (type === 'tool/result') {
      const msg = data.message, id = msg?.toolCallId, name = calls.get(id);
      calls.delete(id);
      if (!name || msg.isError !== false || msg.source?.kind !== 'tool' || msg.source.callId !== id) continue;
      if (msg.content?.length === 1 && msg.content[0].type === 'text') receipts.set(name, msg.content[0].text);
    } else if (type === 'user/message') {
      const {source, content} = data;
      if (!tools.has(source?.name)) continue;
      if (source.kind === 'skill-invocation' && source.form === 'instructions' && content?.length === 1 && content[0].type === 'text') {
        receipts.set(source.name, content[0].text);
      } else if (source.kind === 'imagen-recovery' && records.has(source.name)) {
        records.get(source.name).notified = true;
      }
    } else if (type === 'request/header') {
      const advertised = data.header?.tools ?? [];
      for (const [name, tool] of tools) {
        if (!advertised.some(t => t.name === tool)) continue;
        if (receipts.has(name) || !records.has(name)) records.set(name, {rendered:receipts.get(name)});
      }
      receipts.clear();
      calls.clear();
    }
  }
  return records;
}
