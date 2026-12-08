import { invoke, isTauri } from "@tauri-apps/api/core";

/** Hides or shows the phone's status bar (clock, notifications, battery). */
export async function setStatusBarHidden(hidden: boolean): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke("plugin:media-library|set_status_bar_hidden", { hidden });
  } catch (error) {
    console.warn("Could not change the status bar", error);
  }
}
