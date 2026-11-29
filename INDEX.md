# Imagen

- [README](README.md) covers installation, configuration, and use in a conversation.
- [Host entry](index.js) registers the skills, providers and HTTP routes.
- [Configuration](host/config.mjs) manages credentials and session selections.
- [Tools](host/tools.mjs) controls skill-based access, task ownership and image delivery.
- [GIF handling](host/animation.mjs) validates animations, preserves original files and samples still frames.
- [Saved workflow discovery](host/workflows.mjs) locates named ComfyUI canvas files under the chosen folder.
- [LoRA trigger detection](providers/lora.mjs) locates the active public trigger widget in saved ComfyUI canvases.
- [Canvas compiler](providers/canvas.mjs) resolves subgraphs, positive prompts and resolution controls from installed node definitions.
- [Provider adapters](providers/generate.mjs) submit OpenAI-compatible requests and ComfyUI jobs.
- [Client bundle](client/index.js) is the generated browser entry; edit [its plugin source](client/plugin.js).
- [Composer model menu](client/model-select.js) and [settings styles](client/model-settings.css) adapt the licensed DSH rc.5 controls.
- [Tool views](client/tool-views.js) present generated media, task status and GIF samples; [their styles](client/tool-views.css) match the conversation tool rows.
- [Client build script](scripts/build-client.mjs) assembles the entry and synchronizes the preview.
- [Imagen skill](skills/imagen/SKILL.md) contains the model-facing instructions.
- [Plugin details](docs/DETAIL.md) describes configuration and use.
