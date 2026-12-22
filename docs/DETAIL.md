# Imagen images and video

Choose a model beside the conversation input to generate images, GIFs, SVGs or videos. Choose **Off** to disable Imagen for that conversation.

Add a provider and select the protocol your gateway accepts: OpenAI Images, Gemini, Grok Images or Grok Videos. Each model can override the connection protocol and authentication method. Known IDs prefill new entries only. To enable more features on an existing model, expand its row, apply a capability preset, review defaults and save the provider. You can also copy another model or import and export presets without credentials.

Set quality, complexity, resolution and other defaults per model. The assistant can override them for one request, even when the resolution picker is hidden. Existing image models keep their two-image default. New models default to one output.

For video, use a first frame to animate a still or a reference image to reuse a subject in a new shot. Open a result to play or download the original. Preview and frame extraction use FFmpeg when available; missing previews do not remove saved originals. SVG previews are rasterized and each image layer is available separately.

API keys stay in the profile credential store. For local workflows, enter your ComfyUI installation or workflows folder and choose **Fetch workflows**. Start ComfyUI yourself before running a workflow.

Generation waits up to three minutes before continuing in the background, or can start there immediately. Interrupted Grok jobs with a known request ID resume by checking status, not by resubmitting. If submission status is unknown, check your provider before retrying. Stopping a local wait does not guarantee cancellation or prevent charges.
