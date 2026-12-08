# Editing photos

Warble applies non-destructive changes while keeping the original photo intact.

## Edit sections

The Edit side tab contains Base edit, Style, and Frame.

Base edit affects only the current photo. Style and Frame each offer Global and Custom modes. Global settings affect every photo using that mode; Custom values affect only the selected photo and are saved beside it in the Warble sidecar. Style is applied after the base edit, while Frame controls the presentation frame around the image.

You can compare an edited photo with its original, reset base changes, and save a new JPEG variant. RAW sensor data is not edited directly; choose an editable image variant instead. Edits are shown as you adjust controls without changing the original pixels.

The Style tab includes presets in both Global and Custom modes. Hovering over a preset previews it without saving, including when Custom mode is selected. Base edit and Style have local Revert controls beside their enabled switches. The same Before / After, Revert all, Save Variant, and Delete Variant footer is available in all three tabs.

Saving a variant asks whether to bake the current Style and Frame into the JPEG. These checkbox choices are remembered between saves and application launches. When Style is baked, the new variant opens with Custom style selected and neutral style values, preventing the baked look from being applied twice. Frame follows the same rule: after a frame is baked, the variant uses a neutral Custom frame. If an option is not selected, the corresponding layer continues to follow the variant's normal mode.

Start in [the full view](../../apps/desktop/src/views/full-view/pf-full-view.ts) for the editing experience and [the tool registry](../../packages/editing/src/tools/tool-registry.ts) for available tools.

## Tools

Tools appear in Base edit or Style depending on what they change. Crop changes the photo content region; colour and tone tools change its appearance. The [tool registry](../../packages/editing/src/tools/tool-registry.ts) is the starting point for the tool list.

For rendering and adding tools, see [Image editing](../02-technical/04-image-editing.md). For stored photo changes, see [Library and sync](../02-technical/02-library-and-sync.md).