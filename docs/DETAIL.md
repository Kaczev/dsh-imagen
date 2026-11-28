# Imagen image generation

Imagen adds an image-generation tool to conversations. Configure OpenAI-compatible image APIs and ComfyUI workflows in the plugin settings page, then choose the model or workflow using the image selector beside the conversation input. Choose Off to disable image generation for that conversation.

For local workflows, enter your ComfyUI installation or workflows folder and choose **Fetch workflows**. Open the options for a model or workflow to edit its short-edge presets in pixels. The preset selected beside the conversation input supplies the default for generation. A tool call can override it for one request. Turning resolution selection off uses the first preset.

API keys are kept in the profile credential store, not in the plugin configuration. ComfyUI is only contacted when a generation is requested; the plugin does not start it. The workflow list starts empty and shows the workflows you select from your folder.

Generation can wait in the foreground for up to three minutes before continuing as a background task, or run in the background immediately. A Krea-specific prompt skill is optional and initially disabled.
