import type { PhotoFrame } from "@warble/editing";
import type { FrameControls } from "@warble/ui/editor/index.ts";
import type { FullViewController } from "./full-view-controller";

function globalFrame(view: FullViewController): PhotoFrame {
  const { frameSize, frameColor, frameRadius } = view.viewState.value;
  return { size: frameSize, color: frameColor, radius: frameRadius };
}

/** A custom frame belongs to the photo; otherwise changes go to the global frame. */
export function frameControls(view: FullViewController): FrameControls {
  const target = view.stage.editTarget;
  const global = globalFrame(view);
  return {
    mode: view.editing.frameMode(),
    frame: target ? view.editing.effectiveFrame(target, global) : global,
    canCustomise: !!target,
    setMode: (mode) => view.editing.setFrameMode(mode, global),
    change(patch) {
      if (view.editing.frameMode() === "custom" && target) {
        view.editing.setCustomFrame({ ...view.editing.effectiveFrame(target, global), ...patch });
        return;
      }
      if (patch.size !== undefined) view.viewState.setFrameSize(patch.size as never);
      if (patch.color !== undefined) view.viewState.setFrameColor(patch.color);
      if (patch.radius !== undefined) view.viewState.setFrameRadius(patch.radius as never);
    },
  };
}
