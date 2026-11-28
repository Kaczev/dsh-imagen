# Imagen image generation

Imagen adds an image-generation tool to conversations. Configure OpenAI-compatible image APIs and ComfyUI workflows in the plugin settings page, then choose the model or workflow using the image selector beside the conversation input. Choose Off to disable image generation for that conversation.

For local workflows, enter your ComfyUI installation or workflows folder and use **Get workflows**. Select a saved canvas by name and enable its resolution tiers. In the conversation, the selected tier supplies the default for each generation. When resolution selection is enabled, a tool call can override it for one request. With selection turned off, generation uses the first configured tier.

API keys are kept in the profile credential store, not in the plugin configuration. ComfyUI is only contacted when a generation is requested; the plugin does not start it. The workflow list starts empty and shows the workflows you select from your folder.

Generation can wait in the foreground for up to three minutes before continuing as a background task, or run in the background immediately. A Krea-specific prompt skill is optional and initially disabled.
