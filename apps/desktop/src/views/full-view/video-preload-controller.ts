import { VideoSources, type VideoFrames } from "@warble/media";
import type { StageModel } from "./stage-model";
import type { VariantResolver } from "./variant-resolver";

/** Neighbours, most likely next first, whose videos get their first frame prepared ahead of time. */
const PRELOAD_OFFSETS = [1, -1, 2, 3, -2];

export class VideoPreloadController {
  private syncedInputs: readonly unknown[] = [];

  constructor(
    private readonly stage: StageModel,
    private readonly variants: VariantResolver,
    private readonly frames: Pick<VideoFrames, "preload">,
  ) {}

  syncIfInputsChanged(): void {
    const { photos, index, presenting, playLivePhoto } = this.stage;
    const inputs = [photos, index, presenting, playLivePhoto];
    if (inputs.every((input, position) => input === this.syncedInputs[position])) return;
    this.syncedInputs = inputs;
    this.frames.preload(this.preloadPaths());
  }

  stop(): void {
    this.syncedInputs = [];
    this.frames.preload([]);
  }

  private preloadPaths(): string[] {
    const { photos, index, presenting } = this.stage;
    const active = this.stage.activeVideoPath;
    const candidates: (string | null)[] = presenting ? [] : [this.stage.liveVideoPath];
    for (const offset of PRELOAD_OFFSETS) {
      const photo = photos[index + offset];
      if (!photo) continue;
      candidates.push(presenting ? this.stage.slidePath(photo) : this.variants.resolvedPath(photo));
    }
    return candidates.filter(
      (path): path is string => !!path && path !== active && VideoSources.isVideo(path),
    );
  }
}
