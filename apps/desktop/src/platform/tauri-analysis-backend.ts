import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AnalysisBackend,
  DownloadProgressListener,
  PhotoAnalysisStatus,
  PhotoTagEntry,
  WorkerCountListener,
} from "@warble/library";

export class TauriAnalysisBackend implements AnalysisBackend {
  getPhotoAnalysisStatus(): Promise<PhotoAnalysisStatus> {
    return invoke<PhotoAnalysisStatus>("get_photo_analysis_status");
  }

  async preparePhotoAnalysis(requestId: number, onProgress: DownloadProgressListener): Promise<PhotoAnalysisStatus> {
    const stop = await listen<{ downloaded: number; total: number }>("photo-analysis-download", (event) =>
      onProgress(event.payload.downloaded, event.payload.total),
    );
    try {
      return await invoke<PhotoAnalysisStatus>("prepare_photo_analysis", { requestId });
    } finally {
      stop();
    }
  }

  getPhotoTagIndex(): Promise<PhotoTagEntry[]> {
    return invoke<PhotoTagEntry[]>("get_photo_tag_index");
  }

  async analyzePhotos(
    photoPaths: readonly string[],
    requestId: number,
    onWorkers?: WorkerCountListener,
  ): Promise<PhotoTagEntry[]> {
    const stop = await listen<{ requestId: number; delta: number }>(
      "background-task-workers",
      (event) => {
        if (event.payload.requestId === requestId) onWorkers?.(event.payload.delta);
      },
    );
    try {
      return await invoke<PhotoTagEntry[]>("analyze_photos", { photoPaths, requestId });
    } finally {
      stop();
    }
  }
}
