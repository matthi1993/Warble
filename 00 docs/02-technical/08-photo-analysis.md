# Photo analysis

Warble can tag photos with detected objects and scene/photo-type labels for filtering, and group the faces in them into people. Analysis runs fully offline on the desktop app; it is off by default and enabled in Settings → Performance → Photo analysis. Object detection, scene detection and face detection are separate switches below it (all on by default); only the models of the enabled stages are downloaded and loaded, and a photo is analysed again when a stage is enabled that it has not been through yet.

## Stages

| Stage | Model | Input | Output | Status |
| --- | --- | --- | --- | --- |
| Objects | Ultralytics YOLO26n (COCO, 80 classes), `onnx-community/yolo26n-ONNX` | 640×640, stretched | Boxes with label and score | Done |
| Scenes and photo types | CLIP ViT-B/32 (int8), `Xenova/clip-vit-base-patch32` | 224×224 centre crop | 512-d embedding, zero-shot tags | Done |
| Faces | YuNet 2023mar (MIT), OpenCV Zoo | The 1920 px preview, letterboxed into 640×640 | Face boxes, score and 5 landmarks | Done, every photo |
| Face embeddings | SFace 2021dec (Apache-2.0), OpenCV Zoo | 112×112 aligned crop | 128-d embedding | Done |
| People | Incremental grouping of embeddings | — | Named or unnamed people | Done |

Every stage reads the 1920 px HD rendition (`imaging::hd_image`): it is already EXIF-oriented, covers every supported format (RAW previews, HEIF, PNG, …) and can come from the HD disk cache. Videos are skipped.

YuNet and SFace were chosen over SCRFD and ArcFace/MobileFaceNet from InsightFace because those weights are licensed for non-commercial research only. SFace is a MobileFaceNet-class model; with identical landmarks the pipeline matches OpenCV's reference to cosine 0.99999.

YOLO26 is exported end-to-end (300 candidate boxes, per-class logits), so there is no NMS step. Detections below 0.5 are discarded; objects become tags at 0.7.

Scene tags are zero-shot CLIP classifications over two vocabularies in `analysis/scenes.rs`: places (beach, mountains, kitchen, …) and photo types (portrait, landscape, food, …). Each group is a softmax over its labels plus generic distractor prompts, so a weak match yields no tag. A group contributes at most two tags above its probability threshold.

## Runtime and model files

Inference uses ONNX Runtime through the `ort` crate with `load-dynamic`. The runtime library and models are not part of the app bundle. On first enable they are downloaded once into `<app local data>/analysis-models/`:

| File | Source | Size |
| --- | --- | --- |
| `libonnxruntime.dylib` / `.so` | Microsoft ONNX Runtime 1.23.2 release archive | ~10 MB download |
| `yolo26n.onnx` | `onnx-community/yolo26n-ONNX` at a pinned revision | 10 MB |
| `yunet-2023mar.onnx`, `sface-2021dec.onnx` | `opencv/opencv_zoo` at a pinned commit | 39 MB |
| `clip-vision-q8.onnx`, `clip-text-q8.onnx`, `clip-tokenizer.json` | `Xenova/clip-vit-base-patch32` at a pinned revision | 156 MB |

URLs, revisions and SHA-256 checksums are pinned in `analysis/assets.rs`; a file is only installed after its checksum matches. ONNX Runtime 1.23 is the last release with Intel macOS builds, so `ort` is limited to API level 23. Windows (zip archives) is not wired up yet.

The CLIP text model only runs once per session, to embed the label prompts. The sessions (several hundred MB) are released when analysis is turned off.

Licences: YOLO26 weights are AGPL-3.0 (Ultralytics); CLIP weights are MIT; YuNet is MIT; SFace is Apache-2.0; ONNX Runtime is MIT.

## Faces and people

The face stage is independent of the object stage: it runs on every photo, next to the object and scene models on its own thread. Photos analysed without a stage are not analysed again from scratch: the tag index reports their `missingStages`, and the backend runs just the enabled stages that are missing, merging them into the stored analysis. Which stages a stored analysis contains is derived from its `models` (a `yolo…` id for objects, a `clip…` id for scenes) and the face stage version.

**Detection.** Only large faces can be recognised, so YuNet (which only accepts 640×640 input) searches the preview once, as a whole. There is no tiling and no full-resolution decode. Faces below confidence 0.7, or with fewer than 24 px between the eyes, are dropped.

**Recognition.** Each face is aligned to the ArcFace landmark template (closed-form similarity transform, supersampled when shrinking) and embedded by SFace. Next to the embedding the sidecar stores quality measures: the eye distance in pixels, the sharpness (variance of the Laplacian of the aligned face) and the yaw (nose offset from the eye midpoint in eye distances).

**Quality filter.** Grouping only uses faces with an eye distance ≥ 40 px, sharpness ≥ 100 and |yaw| ≤ 0.45 (`DetectedFace::MIN_GROUP_*`); the others stay stored but ungrouped. The measures live in `photo_faces`, so tuning these limits only needs `assign_people` to run again, not a new analysis. Faces stored before the measures existed have none and are never grouped; the face stage version was bumped, so they are analysed again.

**Grouping.** Each new face joins the person whose mean embedding it matches best (cosine ≥ 0.45), otherwise it starts a new person. On LFW (62 identities, 1,673 faces) this gave 68 groups, every group pure, with 99.4% of each identity in its main group. Person state is the running sum of embeddings in `people.centroid`, so a named person is recognised again after their photos were removed and re-added.

**People list.** Unnamed people seen in a single photo are not listed (mostly bystanders); naming someone lists them regardless. Hidden photos do not count towards a person and are never used as their picture. Naming a person with the name another person already has (case-insensitive) merges the two, which is also how to repair a person that was split in two.

In the app, People is a topic in the sidebar below Albums: each person shows a round picture cropped from the cached thumbnail of their clearest face, their name and photo count, and a pencil to name them. Selecting a person shows their photos in the grid.

Faces and embeddings are stored in the sidecar (`analysis.faces`, so they survive a database reset); names and the grouping live only in SQLite, like albums.

## Background work

`PhotoAnalysisPipeline` (`packages/library`) covers every library photo, not just the visible ones:

1. Load the saved tag index (`get_photo_tag_index`), also while analysis is off, so existing tags stay filterable.
2. If models are missing, download them (`prepare_photo_analysis`) with a "Downloading analysis models" task.
3. Analyse photos that miss an enabled stage in batches of four (`analyze_photos`) with an "Analyzing photos" task.

Each photo runs as a `Background` job on the shared task pool, behind thumbnails and the open photo. Turning analysis off cancels the running batch. Photos that fail are skipped until the next app start; changed images are analysed again.

## Timing

Set `WARBLE_ANALYSIS_TIMING=1` to print one line per analysed photo with the time of each stage (`hd`, `decode`, `yolo`, `clip`, `yunet`, `sface`, `sidecar`, `index`). The face stage runs in parallel with `yolo` and `clip`, so the stage times overlap.

## Persistence

Results are written to the `analysis` field of the Warble JSON sidecar and indexed in SQLite (`photo_analysis`, `photo_tags`). A sidecar from a previous run is reused instead of running the models again, and folder sync hydrates the index from sidecars. Like cached EXIF, the analysis is tied to the source fingerprint and dropped when the image changes.

Sidecar `analysis` object:

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | Integer | Pipeline version (`ANALYSIS_VERSION`). Older results are analysed again. |
| `models` | String array | Model IDs with pinned revisions. |
| `analyzedAt` | Integer | Unix timestamp in seconds. |
| `objects` | Array | `{ label, score, bbox: [x, y, width, height] }`, relative to the oriented image. |
| `scenes` | Array | `{ label, score }` scene and photo-type tags. |
| `embedding` | String, optional | Base64 of the L2-normalised CLIP image embedding (512 little-endian `f32`s). |
| `faces` | Object, optional | Absent until the face stage ran. `version` and `faces`: `{ bbox: [x, y, width, height], score, embedding, eyeDistance, sharpness, yaw }` where `embedding` is base64 of 128 little-endian `f32`s. |

The stored embedding allows text search ("dog on a beach") and similar-photo search later without re-running CLIP.

## Filtering

The grid's filter panel offers Scenes and Objects multi-selects listing the tags present in the current photos with counts. A photo must carry every selected tag; unanalysed photos never match a tag filter.
