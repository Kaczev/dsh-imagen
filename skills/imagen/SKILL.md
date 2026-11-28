---
name: imagen
description: Use when asked to generate or edit images.
---

# Image generation

- Quote any wording that must appear in the image verbatim, preserving its spelling, capitalization, and line breaks.
- For a targeted edit, specify the change and what must stay the same.
- With multiple input images, refer to them by their order in `images` and state what to take from each.
- When the user leaves the visual direction open, add concrete details that serve the image’s intended use.
- Set `resolution` to a positive integer to override the selected short edge in pixels for one call.
- Set `aspect_ratio` as W:H when the composition calls for a particular shape. Common choices include 1:1, 4:3, 3:4, 3:2, 2:3, 16:9 and 9:16. Omit it for a square API image or the workflow’s saved shape.
- Pass attachment IDs in `images` only when the request uses those images as references. Omit `images` for text-to-image generation.
