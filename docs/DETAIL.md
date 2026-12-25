# Imagen images and video

Choose an image model or ComfyUI workflow and a video model beside the conversation input. Each picker remembers its own resolution. Choose **Off** in both to disable Imagen for that conversation.

Add the provider’s base URL and API key, then choose the protocol for each model. Imagen supports OpenAI Images, Gemini, Grok, Seedance, MiniMax, HappyWan, mode-based video, prediction and unified APIs. For custom JSON APIs, map request and result fields, and add polling for asynchronous jobs. Video results need a direct MP4 URL.

Known model IDs prefill new entries only. To change an existing model, expand its row, apply a preset, review defaults and save the provider. Copy or export a preset to reuse its protocol, limits and typed parameters without credentials.

Protocols that require public media URLs upload local reference material to the configured HTTPS provider automatically. Anyone with the returned temporary link may view that material. Other protocols continue to send supported media inline.

Set quality, complexity, resolution and other defaults per model. The assistant can override them for one request, even when the resolution picker is hidden. Existing image models keep their two-image default. New models default to one output.

For video, use a first frame to animate a still or a reference image to reuse a subject in a new shot. Open a result to play or download the original. Preview and frame extraction use FFmpeg when available; missing previews do not remove saved originals. SVG previews are rasterized and each image layer is available separately.

API keys stay in the profile credential store. For local workflows, enter your ComfyUI installation or workflows folder and choose **Fetch workflows**. Start ComfyUI yourself before running a workflow.

Generation waits up to three minutes before continuing in the background, or can start there immediately. Interrupted video and asynchronous image jobs with a known request ID resume by checking status. If submission status is unknown, check your provider before retrying. Stopping a local wait does not guarantee cancellation or prevent charges.
