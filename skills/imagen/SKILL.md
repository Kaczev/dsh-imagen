---
name: imagen
description: Load to generate or edit images, animated GIFs, SVGs or videos.
---

<!-- prompt --># Exact text

<!-- prompt -->Quote on-image text verbatim, including capitalization and line breaks. Assign each text block to its location.

<!-- images --># References and layout

<!-- edit -->When combining references, identify them in input order. State what to take from each and which image controls the layout.

<!-- images -->If an existing image already establishes the geometry and viewpoint, reuse it. Otherwise, when placement must be exact, sketch or composite the layout first. Use generation to refine the appearance.

<!-- images -->If objects overlap ambiguously, work from back to front. Check the base when you can see it, then draw the foreground directly over it, keeping scale and alignment fixed.

<!-- edit -->If the geometry is wrong, correct the sketch or swap the reference before adding more prompt detail.

<!-- local --># Local edits

<!-- alpha -->Use transparent areas in a PNG mask to define the editable region.
<!-- binary -->Use a binary mask on an opaque source: white edits, black preserves. Include shadows and reflections when removing an object.
<!-- markup -->Use a separate markup layer to point out a target without drawing on the source.

<!-- video --># Video references

<!-- first -->To animate a still, pin it as the first frame.
<!-- reference -->Use reference images for appearance and composition.
<!-- roles -->Use reference images for appearance and composition. Pin the first frame only when the opening must match it.

<!-- transition -->For a continuous transition, keep subject identity, spatial relationships and camera direction consistent across keyframes.

<!-- loop -->For a seamless loop, match the boundary frames and preserve motion direction and speed across the cut.

<!-- transfer -->When transferring motion, separate the subject’s appearance from the movement reference.

<!-- shots -->For multi-shot sequences, carry forward the details that must stay consistent and describe what changes in each shot.

<!-- motion --># Motion review

<!-- motion -->When checking a loop, compare the last few frames with the first few. Matching endpoints can still hide a pause or a sudden reversal.
