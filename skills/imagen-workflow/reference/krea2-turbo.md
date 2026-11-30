# Krea 2 Turbo text-to-image

Build a local API graph from the steps below. Use `imagen_nodes` to confirm each node's input names and output indices. Check the three loader dropdowns for the exact filenames on the current server. The [official Krea 2 guide](https://docs.comfy.org/tutorials/image/krea/krea-2) documents the Turbo weights and sampling settings.

## Load the model components

| Node | Inputs | Output used |
| --- | --- | --- |
| `UNETLoader` | `unet_name` selects the Turbo diffusion model, normally `krea2_turbo_fp8_scaled.safetensors`. Set `weight_dtype` to `default`. | `MODEL` |
| `CLIPLoader` | `clip_name` selects `qwen3vl_4b_fp8_scaled.safetensors`. Set `type` to `krea2`. | `CLIP` |
| `VAELoader` | `vae_name` selects `qwen_image_vae.safetensors`. | `VAE` |

## Wire the image pipeline

1. Add two `CLIPTextEncode` nodes. Connect the same `CLIPLoader` output to both `clip` inputs. Put the image prompt in one `text` input and leave the other `text` input empty.
2. Add `EmptySD3LatentImage` with `width` and `height` set to the desired dimensions and `batch_size` set to `1`. Use 1024 × 1024 for a square starting point.
3. Add `KSampler`. Connect the diffusion loader to `model`, the two encoders to `positive` and `negative` respectively, and the empty latent to `latent_image`. The negative port still requires a connection at `cfg: 1.0`. Set `steps` to `8`, `cfg` to `1.0`, `sampler_name` to `er_sde`, `scheduler` to `simple`, and `denoise` to `1.0`. Supply an integer `seed`.
4. Add `VAEDecode`. Connect the sampler's `LATENT` output to `samples` and the VAE loader to `vae`. Connect the decoder's `IMAGE` output to `SaveImage.images` and set `SaveImage.filename_prefix`.

Assign a distinct string ID to each node. Use the upstream node ID and its zero-based output index for every connection, then submit the complete graph as a draft. The pipeline uses core nodes and requires no LoRA or prompt enhancement node.
