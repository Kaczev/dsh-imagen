---
name: imagen-workflow
description: Load to inspect, create or manage ComfyUI workflows, or to restore missing workflow tools.
---

When editing a workflow, inspect it first and preserve unrelated nodes, connections, and defaults. When starting from scratch, use a documented pipeline for the intended model family. Check new node definitions and model choices against the connected ComfyUI server; do not guess class names, ports, or model filenames. Submit the complete ComfyUI API graph, not the editor canvas. Each string node ID maps to a node with `class_type` and `inputs`. Each connection is `[sourceNodeId, outputIndex]` and must reference an existing node and a valid zero-based output.

For Krea 2 Turbo text-to-image, read [Build a Krea 2 Turbo workflow](reference/krea2-turbo.md).
