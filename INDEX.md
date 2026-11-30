# Imagen

- [README](README.md) covers installation, configuration, and use in a conversation.
- [Host entry](index.js) registers the skills, providers and HTTP routes.
- [Configuration](host/config.mjs) manages credentials and session selections.
- [Host API](host/api.mjs) serves the picker catalog and streams workflow selection updates to the composer.
- [Tools](host/tools.mjs) controls skill-based access, task ownership and image delivery.
- [GIF handling](host/animation.mjs) validates animations, preserves original files and samples still frames.
- [Workflow actions](host/workflow-actions.mjs) manage session drafts and saved library entries.
- [Workflow files](host/workflows.mjs) discover, read, save, and recycle ComfyUI graphs in the configured library.
- [LoRA trigger detection](providers/lora.mjs) locates the active public trigger widget in saved ComfyUI canvases.
- [Canvas compiler](providers/canvas.mjs) resolves subgraphs, positive prompts and resolution controls from installed node definitions.
- [Provider adapters](providers/generate.mjs) submit OpenAI-compatible requests and ComfyUI jobs.
- [ComfyUI node lookup](providers/comfy-nodes.mjs) searches and summarizes installed node definitions.
- [Client bundle](client/index.js) is the generated browser entry; edit [its plugin source](client/plugin.js).
- [Composer model menu](client/model-select.js) and [settings styles](client/model-settings.css) adapt the licensed DSH rc.5 controls.
- [Tool views](client/tool-views.js) present generated media, task status and GIF samples; [their styles](client/tool-views.css) match the conversation tool rows.
- [Client build script](scripts/build-client.mjs) assembles the entry and synchronizes the preview.
- [Generation skill](skills/imagen/SKILL.md) and [workflow skill](skills/imagen-workflow/SKILL.md) contain the model-facing instructions.
- [Plugin details](docs/DETAIL.md) describes configuration and use.
