import type { TaskTracker } from "@warble/core";
import {
  DatePhotoIndex,
  ExifReader,
  PhotoAnalysisPipeline,
  PhotoProcessingPipeline,
  PhotoTagIndex,
  RatingStore,
  VariantStore,
  type AnalysisBackend,
  type LibraryBackend,
} from "@warble/library";
import type { MediaServices } from "./media-services";

export class LibraryServices {
  readonly ratings: RatingStore;
  readonly variants: VariantStore;
  readonly exif: ExifReader;
  readonly processing: PhotoProcessingPipeline;
  readonly dates: DatePhotoIndex;
  readonly tags = new PhotoTagIndex();
  readonly analysis: PhotoAnalysisPipeline;

  constructor(
    readonly backend: LibraryBackend,
    tasks: TaskTracker,
    media: MediaServices,
    analysisBackend: AnalysisBackend,
  ) {
    this.ratings = new RatingStore(backend);
    this.variants = new VariantStore(backend);
    this.exif = new ExifReader(backend);
    const thumbnailWarmer = { warm: (paths: readonly string[]) => media.thumbnails.prefetch(paths) };
    this.processing = new PhotoProcessingPipeline(backend, media.requests, thumbnailWarmer, tasks);
    this.dates = new DatePhotoIndex(this.processing);
    this.analysis = new PhotoAnalysisPipeline(analysisBackend, media.requests, tasks, this.tags);
  }
}
