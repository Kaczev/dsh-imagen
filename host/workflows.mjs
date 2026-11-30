import path from 'node:path';
import { readdir, realpath, lstat, open, writeFile } from 'node:fs/promises';
import { realpathSync, lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { activeTrigger } from '../providers/lora.mjs';

const workflowFolders = ['user/default/workflows', 'ComfyUI/user/default/workflows', 'workflows'];
const capabilityCache = new Map();
const maxFileBytes = 16 * 1024 * 1024;
const runFile = promisify(execFile);
const record = value => value !== null && typeof value === 'object' &&
  [null, Object.prototype].includes(Object.getPrototypeOf(value));
const nodeId = /^[\w-]+(?:[.:][\w-]+)*$/;
const reservedName = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i;

function safeComponent(part) {
  return part && !part.startsWith('.') && !/[ .]$|[<>:"/\\|?*\x00-\x1f]/.test(part) &&
    !reservedName.test(part.split('.')[0].trimEnd());
}

export const workflowId = relative => `wf-${createHash('sha256').update(relative).digest('hex').slice(0, 24)}`;
export function validPath(relative) {
  return typeof relative === 'string' && relative.endsWith('.json') && relative.split('/').every(safeComponent);
}

function absoluteFolder(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw Error('Choose an absolute ComfyUI or workflows folder.');
  return folder;
}

function insideRoot(root, file) {
  const local = path.relative(root, file);
  return local && local !== '..' && !local.startsWith('..' + path.sep) && !path.isAbsolute(local);
}

function confinedPath(root, relative, resolve) {
  const expected = path.join(root, relative);
  const check = file => {
    // Reject aliases (including reparse points along the path) and paths leaving the library.
    if (!insideRoot(root, file) || path.relative(expected, file)) throw Error('Workflow is outside the selected folder or uses an alias.');
    return file;
  };
  const resolved = resolve(expected);
  return typeof resolved === 'string' ? check(resolved) : resolved.then(check);
}

async function workflowRoot(folder) {
  const root = await realpath(absoluteFolder(folder));
  if (!(await lstat(root)).isDirectory()) throw Error('Choose a workflows folder.');
  for (const sub of workflowFolders) {
    const candidate = path.join(root, sub);
    const info = await lstat(candidate, {throwIfNoEntry:false}).catch(error => {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    });
    if (info?.isSymbolicLink() || info?.isDirectory()) return confinedPath(root, sub, realpath);
  }
  return root;
}

function workflowRootSync(folder) {
  const root = realpathSync(absoluteFolder(folder));
  for (const sub of workflowFolders) {
    const info = lstatSync(path.join(root, sub), {throwIfNoEntry:false});
    if (info?.isSymbolicLink() || info?.isDirectory()) return confinedPath(root, sub, realpathSync);
  }
  return root;
}

export function validateWorkflowGraph(graph) {
  const entries = record(graph) && Object.entries(graph);
  if (!entries?.length) throw Error('Expected a non-empty ComfyUI API workflow graph.');
  for (const [id, node] of entries) {
    if (!nodeId.test(id) || id === '__proto__' || !record(node) ||
      !Object.hasOwn(node, 'class_type') || typeof node.class_type !== 'string' || !node.class_type.trim() ||
      !Object.hasOwn(node, 'inputs') || !record(node.inputs) || (Object.hasOwn(node, '_meta') && !record(node._meta))) {
      throw Error(`Invalid ComfyUI API workflow node ${id}.`);
    }
    for (const [key, value] of Object.entries(node.inputs)) {
      // ComfyUI API exports wrap widget arrays in an object; bare arrays are links.
      if (!Array.isArray(value)) continue;
      const [source, output] = value;
      if (value.length !== 2 || typeof source !== 'string' || !Object.hasOwn(graph, source) ||
        !Number.isSafeInteger(output) || output < 0) {
        throw Error(`Invalid ComfyUI API workflow link ${id}.${key}.`);
      }
    }
  }
}

function parseWorkflow(text) {
  const graph = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (Array.isArray(graph?.nodes) && (Array.isArray(graph.links) || (graph.version === 1 && graph.links === undefined)) &&
    graph.nodes.every(node => record(node) && (typeof node.id === 'number' || typeof node.id === 'string') && typeof node.type === 'string' && node.type)) {
    return {format:'canvas', canvas:graph};
  }
  validateWorkflowGraph(graph);
  return {format:'api', graph};
}

async function verifiedFile(root, relative) {
  if (!validPath(relative)) throw Error('Invalid workflow path.');
  const file = await confinedPath(root, relative, realpath);
  const info = await lstat(file);
  if (!info.isFile()) throw Error('Expected a regular workflow file.');
  return {file, info};
}

async function readWorkflow(root, relative) {
  const {file, info} = await verifiedFile(root, relative);
  if (info.size > maxFileBytes) throw Error('Workflow exceeds the supported file size.');
  const handle = await open(file, 'r');
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino) throw Error('Workflow changed while opening it.');
    if (opened.size > maxFileBytes) throw Error('Workflow exceeds the supported file size.');
    const bytes = Buffer.allocUnsafe(opened.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const {bytesRead} = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== opened.size) throw Error('Workflow changed while reading it.');
    return parseWorkflow(bytes.toString('utf8', 0, length));
  } finally {
    await handle.close();
  }
}

// Tool admission is synchronous. Cache only the capability, never the graph used for submission.
export function workflowHasActiveTrigger(selection) {
  if (selection?.kind !== 'comfy' || !validPath(selection.path) || !path.isAbsolute(selection.workflowFolder || '')) return false;
  try {
    const root = workflowRootSync(selection.workflowFolder);
    const file = confinedPath(root, selection.path, realpathSync);
    const info = lstatSync(file, {bigint:true});
    if (!info.isFile() || info.size > BigInt(maxFileBytes)) return false;
    const stamp = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    const cached = capabilityCache.get(file);
    if (cached?.stamp === stamp) return cached.active;
    const {canvas} = parseWorkflow(readFileSync(file, 'utf8'));
    const active = Boolean(canvas && activeTrigger(canvas));
    if (capabilityCache.size >= 64) capabilityCache.delete(capabilityCache.keys().next().value);
    capabilityCache.set(file, {stamp, active});
    return active;
  } catch {
    return false;
  }
}

export async function loadWorkflowFile(folder, relative) {
  return readWorkflow(await workflowRoot(folder), relative);
}

export async function loadWorkflowCanvas(folder, relative) {
  const {canvas} = await loadWorkflowFile(folder, relative);
  if (!canvas) throw Error('Expected a saved ComfyUI canvas workflow.');
  return canvas;
}

function workflowEntry(relative, format) {
  return {id:workflowId(relative), name:path.posix.basename(relative, '.json'), path:relative, format};
}

export async function discoverWorkflows(folder) {
  const root = await workflowRoot(folder);
  const workflows = [];
  let entries = 0;
  async function scan(directory, relative = '', depth = 0) {
    for (const item of await readdir(directory, {withFileTypes:true})) {
      if (++entries > 10000) throw Error('Choose a more specific workflows folder.');
      if (item.isSymbolicLink() || !safeComponent(item.name)) continue;
      const file = path.posix.join(relative, item.name);
      if (item.isDirectory() && depth < 8) {
        const child = await confinedPath(root, file, realpath).catch(() => undefined);
        if (child) await scan(child, file, depth + 1);
      }
      if (!item.isFile() || !validPath(file)) continue;
      const loaded = await readWorkflow(root, file).catch(() => undefined);
      if (loaded) workflows.push(workflowEntry(file, loaded.format));
    }
  }
  await scan(root);
  return workflows.sort((a,b) => a.path.localeCompare(b.path));
}

export function workflowFileName(name) {
  if (typeof name !== 'string') throw Error('Enter a safe workflow filename.');
  const label = name.trim().replace(/\.json$/i, '');
  const relative = `${label}.json`;
  if (!safeComponent(label) || !validPath(relative) || Buffer.byteLength(relative, 'utf8') > 255) {
    throw Error('Enter a safe workflow filename.');
  }
  return relative;
}

export async function saveWorkflowGraph(folder, name, graph) {
  const relative = workflowFileName(name);
  validateWorkflowGraph(graph);
  const text = JSON.stringify(graph, null, 2) + '\n';
  if (Buffer.byteLength(text, 'utf8') > maxFileBytes) throw Error('Workflow exceeds the supported file size.');
  const root = await workflowRoot(folder);
  try {
    await writeFile(path.join(root, relative), text, {flag:'wx'});
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('A workflow with this filename already exists.', {cause:error});
    throw error;
  }
  return workflowEntry(relative, 'api');
}

// IFileOperation can choose permanent deletion even with FOFX_RECYCLEONDELETE.
// Cancel in PreDeleteItem unless Windows has selected recycling for this item.
const recycleScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;

namespace Imagen {
  [ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOperation {
    void Advise(IntPtr sink, out uint cookie);
    void Unadvise(uint cookie);
    void SetOperationFlags(uint flags);
    void SetProgressMessage(IntPtr message);
    void SetProgressDialog(IntPtr dialog);
    void SetProperties(IntPtr properties);
    void SetOwnerWindow(IntPtr window);
    void ApplyPropertiesToItem(IntPtr item);
    void ApplyPropertiesToItems(IntPtr items);
    void RenameItem(IntPtr item, IntPtr name, IntPtr sink);
    void RenameItems(IntPtr items, IntPtr name);
    void MoveItem(IntPtr item, IntPtr destination, IntPtr name, IntPtr sink);
    void MoveItems(IntPtr items, IntPtr destination);
    void CopyItem(IntPtr item, IntPtr destination, IntPtr name, IntPtr sink);
    void CopyItems(IntPtr items, IntPtr destination);
    void DeleteItem(IntPtr item, IFileOperationProgressSink sink);
    void DeleteItems(IntPtr items);
    void NewItem(IntPtr destination, uint attributes, IntPtr name, IntPtr template, IntPtr sink);
    void PerformOperations();
    void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)] out bool aborted);
  }

  [ComImport, Guid("04b0f1a7-9490-44bc-96e1-4296a31252e2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOperationProgressSink {
    [PreserveSig] int StartOperations();
    [PreserveSig] int FinishOperations(int result);
    [PreserveSig] int PreRenameItem(uint flags, IntPtr item, IntPtr name);
    [PreserveSig] int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr created);
    [PreserveSig] int PreMoveItem(uint flags, IntPtr item, IntPtr destination, IntPtr name);
    [PreserveSig] int PostMoveItem(uint flags, IntPtr item, IntPtr destination, IntPtr name, int result, IntPtr created);
    [PreserveSig] int PreCopyItem(uint flags, IntPtr item, IntPtr destination, IntPtr name);
    [PreserveSig] int PostCopyItem(uint flags, IntPtr item, IntPtr destination, IntPtr name, int result, IntPtr created);
    [PreserveSig] int PreDeleteItem(uint flags, IntPtr item);
    [PreserveSig] int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr created);
    [PreserveSig] int PreNewItem(uint flags, IntPtr destination, IntPtr name);
    [PreserveSig] int PostNewItem(uint flags, IntPtr destination, IntPtr name, IntPtr template, uint attributes, int result, IntPtr created);
    [PreserveSig] int UpdateProgress(uint total, uint completed);
    [PreserveSig] int ResetTimer();
    [PreserveSig] int PauseTimer();
    [PreserveSig] int ResumeTimer();
  }

  [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
  public sealed class RecycleOnly : IFileOperationProgressSink {
    const int Abort = unchecked((int)0x80004004);
    const uint DeleteRecycleIfPossible = 0x80;
    readonly string file;
    bool recycled;
    RecycleOnly(string file) { this.file = file; }

    public int PreDeleteItem(uint flags, IntPtr item) {
      if ((flags & DeleteRecycleIfPossible) == 0) return Abort;
      try {
        if ((File.GetAttributes(file) & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0) return Abort;
        for (string parent = Path.GetDirectoryName(file); parent != null; parent = Path.GetDirectoryName(parent)) {
          if ((File.GetAttributes(parent) & FileAttributes.ReparsePoint) != 0) return Abort;
        }
        return 0;
      } catch { return Abort; }
    }
    public int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr created) {
      recycled = result >= 0 && created != IntPtr.Zero;
      return 0;
    }
    public int StartOperations() { return 0; }
    public int FinishOperations(int result) { return 0; }
    public int PreRenameItem(uint flags, IntPtr item, IntPtr name) { return Abort; }
    public int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr created) { return 0; }
    public int PreMoveItem(uint flags, IntPtr item, IntPtr destination, IntPtr name) { return Abort; }
    public int PostMoveItem(uint flags, IntPtr item, IntPtr destination, IntPtr name, int result, IntPtr created) { return 0; }
    public int PreCopyItem(uint flags, IntPtr item, IntPtr destination, IntPtr name) { return Abort; }
    public int PostCopyItem(uint flags, IntPtr item, IntPtr destination, IntPtr name, int result, IntPtr created) { return 0; }
    public int PreNewItem(uint flags, IntPtr destination, IntPtr name) { return Abort; }
    public int PostNewItem(uint flags, IntPtr destination, IntPtr name, IntPtr template, uint attributes, int result, IntPtr created) { return 0; }
    public int UpdateProgress(uint total, uint completed) { return 0; }
    public int ResetTimer() { return 0; }
    public int PauseTimer() { return 0; }
    public int ResumeTimer() { return 0; }

    [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, PreserveSig=false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IntPtr item);

    public static void Send(string file) {
      var fileOperation = new Guid("3ad05575-8857-4850-9277-11b85bdb8e09");
      var shellItem = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
      var operation = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(fileOperation, true));
      IntPtr item = IntPtr.Zero;
      try {
        // RECYCLEONDELETE, ADDUNDORECORD, EARLYFAILURE, NOERRORUI, NOCONFIRMATION, SILENT
        operation.SetOperationFlags(0x00080000 | 0x20000000 | 0x00100000 | 0x0400 | 0x0010 | 0x0004);
        SHCreateItemFromParsingName(file, IntPtr.Zero, ref shellItem, out item);
        var sink = new RecycleOnly(file);
        operation.DeleteItem(item, sink);
        operation.PerformOperations();
        bool aborted;
        operation.GetAnyOperationsAborted(out aborted);
        if (aborted || !sink.recycled) throw new IOException("Windows did not confirm that the workflow was recycled.");
      } finally {
        if (item != IntPtr.Zero) Marshal.Release(item);
        Marshal.ReleaseComObject(operation);
      }
    }
  }
}
'@
[Imagen.RecycleOnly]::Send($env:IMAGEN_FILE_TO_RECYCLE)
`;

export async function recycleWorkflowFile(folder, relative) {
  const {file} = await verifiedFile(await workflowRoot(folder), relative);
  if (process.platform !== 'win32') throw Error('The workflow Recycle Bin is only available on Windows.');
  const windows = process.env.SystemRoot;
  if (!windows || !path.isAbsolute(windows)) throw Error('Windows PowerShell is unavailable for recycling.');
  const powershell = path.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    await runFile(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(recycleScript, 'utf16le').toString('base64')], {
      env:{...process.env, IMAGEN_FILE_TO_RECYCLE:file}, windowsHide:true,
    });
  } catch (error) {
    throw Error('Windows could not move this workflow to the Recycle Bin.', {cause:error});
  }
}
