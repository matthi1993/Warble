import type { EditStatePort } from "./edit-state-port";
import type { ImageLoadingPort } from "./image-loading-port";

/** What each app supplies: where images come from and which edits apply. */
export interface ViewerDependencies {
  readonly images: ImageLoadingPort;
  readonly edits: EditStatePort;
}
