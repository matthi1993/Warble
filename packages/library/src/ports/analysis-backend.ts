import type { PhotoTagEntry } from "../analysis/photo-tags";

export interface PhotoAnalysisStatus {
  /** False when this device cannot run the analysis models. */
  supported: boolean;
  /** True when the models are downloaded and analysis can run offline. */
  ready: boolean;
  /** Bytes still to download before analysis can run. */
  downloadBytes: number;
}

export type DownloadProgressListener = (downloaded: number, total: number) => void;
export type WorkerCountListener = (delta: number) => void;

export interface AnalysisBackend {
  getPhotoAnalysisStatus(): Promise<PhotoAnalysisStatus>;
  /** Downloads missing models once; cancellable through the request id. */
  preparePhotoAnalysis(requestId: number, onProgress: DownloadProgressListener): Promise<PhotoAnalysisStatus>;
  /** Tags of every photo analysed with the current models. */
  getPhotoTagIndex(): Promise<PhotoTagEntry[]>;
  /** Analyses a batch; photos that could not be analysed are missing from the result. */
  analyzePhotos(
    photoPaths: readonly string[],
    requestId: number,
    onWorkers?: WorkerCountListener,
  ): Promise<PhotoTagEntry[]>;
}
