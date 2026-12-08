import { app } from "@app/composition/app";
import { EditingEditState, type ViewerDependencies } from "@warble/viewer";
import { MediaImageLoading } from "./media-image-loading";

export const viewerDependencies: ViewerDependencies = {
  images: new MediaImageLoading(app.media),
  edits: new EditingEditState(app.editing, app.recipes),
};
