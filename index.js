import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Config, validateConfig } from './host/config.mjs';
import { installApi } from './host/api.mjs';
import { installTools } from './host/tools.mjs';
import { workflowHasActiveTrigger } from './host/workflows.mjs';
import { createWorkflowActions } from './host/workflow-actions.mjs';
import { generate } from './providers/generate.mjs';

export { Config };
export const name = 'dsh-imagen';
export const inject = ['connection', 'credentials', 'configEditor', 'attachments', 'tools', 'skills', 'agents', 'llm', 'systemPrompt'];

function skill(name) {
  const directory = new URL(`./skills/${name}/`, import.meta.url);
  const path = fileURLToPath(new URL('SKILL.md', directory));
  const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  const [, description, content] = /^---\nname: [^\n]+\ndescription: ([^\n]+)\n---\n([\s\S]*)$/.exec(text);
  return { name, description, content, path, source: 'runtime', resourceBase: { kind: 'directory', path: fileURLToPath(directory) } };
}

export async function apply(ctx, rawConfig) {
  const config = validateConfig(rawConfig.get());
  const imagen = skill('imagen');
  let removeKrea;
  const updateKrea = ({ kreaEnabled }) => {
    if (kreaEnabled && !removeKrea) removeKrea = ctx.skills.register(skill('krea2-image-prompt'));
    if (!kreaEnabled && removeKrea) { removeKrea(); removeKrea = undefined; }
  };
  updateKrea(config);
  const api = installApi(ctx, config, updateKrea);
  ctx.on('app-boot/config-reload', () => {
    void api.state.reload(() => rawConfig.get()).catch(error => ctx.logger.warn('Imagen configuration reload failed', error));
  });
  const tools = installTools(ctx, {
    getSelection: api.state.getSelection,
    workflowHasActiveTrigger,
    workflowActions: createWorkflowActions(api.state),
    generate: async (selection, args, options) => {
      const apiKey = selection.connectionId ? await api.state.getApiKey(selection.connectionId, selection.url) : undefined;
      return generate({ ...selection, apiKey }, args, options, ctx.attachments);
    },
    skills: { imagen, workflow:skill('imagen-workflow') }, taskStore: api.taskStore,
  });
  api.attachTools(tools);
  ctx.effect(() => () => { tools?.dispose?.(); api.dispose(); removeKrea?.(); });
  await tools.ready;
}
