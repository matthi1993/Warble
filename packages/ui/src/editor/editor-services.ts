import type { EditingContext, ToolRegistry } from "@warble/editing";
import type { PresetDialogs } from "./post/post-presets-controller";

/** What the style cards need from the app that hosts them. */
export interface EditorServices {
  editing: EditingContext;
  tools: ToolRegistry;
  dialogs: PresetDialogs;
}
