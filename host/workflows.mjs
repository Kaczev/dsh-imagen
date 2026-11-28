import path from 'node:path';
import { readdir, realpath, stat, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { realpathSync, statSync, readFileSync } from 'node:fs';
import { activeTrigger } from '../providers/lora.mjs';

const workflowFolders = ['user/default/workflows', 'ComfyUI/user/default/workflows', 'workflows'];
const capabilityCache = new Map();

export const workflowId = relative => `wf-${createHash('sha256').update(relative).digest('hex').slice(0, 24)}`;
export function validPath(relative) {
  return typeof relative === 'string' && !/[\\:\x00]/.test(relative) && relative.endsWith('.json') && relative.split('/').every(part => part && part !== '.' && part !== '..');
}
async function workflowRoot(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw Error('Choose an absolute ComfyUI or workflows folder.');
  const root = await realpath(folder);
  for (const sub of workflowFolders) {
    const candidate = path.join(root, sub);
    if (await stat(candidate).then(s => s.isDirectory(), () => false)) return realpath(candidate);
  }
  return root;
}
function insideRoot(root, file) {
  const local = path.relative(root, file);
  return local !== '..' && !local.startsWith('..' + path.sep) && !path.isAbsolute(local);
}
const parseCanvas = text => {
  const canvas = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!Array.isArray(canvas?.nodes) || !Array.isArray(canvas?.links)) throw Error('Expected a saved ComfyUI canvas workflow.');
  return canvas;
};
async function readCanvas(root, relative) {
  if (!validPath(relative)) throw Error('Invalid workflow path.');
  const file = await realpath(path.join(root, relative));
  if (!insideRoot(root, file)) throw Error('Workflow is outside the selected folder.');
  const metadata = await stat(file);
  if (!metadata.isFile() || metadata.size > 16 * 1024 * 1024) throw Error('Workflow exceeds the supported file size.');
  return parseCanvas(await readFile(file, 'utf8'));
}
// Tool admission is synchronous. Cache only the capability, never the graph used for submission.
export function workflowHasActiveTrigger(selection) {
  if (selection?.kind !== 'comfy' || !validPath(selection.path) || !path.isAbsolute(selection.workflowFolder || '')) return false;
  try {
    const base = realpathSync(selection.workflowFolder);
    const folder = workflowFolders.map(sub => path.join(base, sub)).find(dir => statSync(dir, {throwIfNoEntry:false})?.isDirectory());
    const root = folder ? realpathSync(folder) : base;
    const file = realpathSync(path.join(root, selection.path));
    if (!insideRoot(root, file)) return false;
    const info = statSync(file, {bigint:true});
    if (!info.isFile() || info.size > 16n * 1024n * 1024n) return false;
    const stamp = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    const cached = capabilityCache.get(file);
    if (cached?.stamp === stamp) return cached.active;
    const canvas = parseCanvas(readFileSync(file, 'utf8'));
    const active = Boolean(activeTrigger(canvas));
    if (capabilityCache.size >= 64) capabilityCache.delete(capabilityCache.keys().next().value);
    capabilityCache.set(file, {stamp, active});
    return active;
  } catch {
    return false;
  }
}

export async function loadWorkflowCanvas(folder, relative) {
  return readCanvas(await workflowRoot(folder), relative);
}
export async function discoverWorkflows(folder) {
  const root = await workflowRoot(folder);
  const workflows = [];
  let entries = 0;
  async function scan(relative = '', depth = 0) {
    for (const item of await readdir(path.join(root, relative), {withFileTypes:true})) {
      if (++entries > 10000) throw Error('Choose a more specific workflows folder.');
      if (item.isSymbolicLink() || item.name.startsWith('.')) continue;
      const file = path.posix.join(relative, item.name);
      if (item.isDirectory() && depth < 8) await scan(file, depth + 1);
      if (!item.isFile() || !validPath(file)) continue;
      try { await readCanvas(root, file); } catch { continue; }
      workflows.push({id:workflowId(file), name:path.posix.basename(file, '.json'), path:file});
    }
  }
  await scan();
  return workflows.sort((a,b) => a.path.localeCompare(b.path));
}
