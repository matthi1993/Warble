import type { EffectId, EffectSettingsMap } from "@warble/render";
import type { CropEdit } from "../crop/crop-edit";
import type { EditMode, PhotoFrame, CustomStyleSettings } from "./photo-edit";
import type { EffectCatalog } from "../effects/effect-catalog";
import type { PersistedPhotoEdit, PhotoEditRepository } from "../ports/photo-edit-repository";
import type { PhotoEdit } from "./photo-edit";
import { PhotoSaveQueue } from "./photo-save-queue";

const SAVE_DELAY_MS = 150;
const ROW_EFFECT_IDS = ["tone", "curve", "color"] as const;

export type RowEffectId = (typeof ROW_EFFECT_IDS)[number];

/** Crop, tone, curve and color: saved as one native row per photo. Neutral effects are never kept. */
export class PhotoEditTable {
  private readonly edits = new Map<string, PhotoEdit>();
  private readonly saves = new PhotoSaveQueue(SAVE_DELAY_MS, (path) => this.save(path));
  private loaded = false;
  private loadPromise: Promise<void> | null = null;

  constructor(
    private readonly repository: PhotoEditRepository,
    private readonly catalog: EffectCatalog,
    private readonly notify: (path: string | null) => void,
  ) {}

  owns(id: EffectId): id is RowEffectId {
    return (ROW_EFFECT_IDS as readonly string[]).includes(id);
  }

  load(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = this.repository
      .getPhotoEdits()
      .then((rows) => {
        for (const row of rows) this.adopt(row);
        this.loaded = true;
        this.notify(null);
      })
      .catch((error) => {
        console.error("Failed to load photo edits", error);
        this.loaded = true;
      });
    return this.loadPromise;
  }

  reload(): Promise<void> {
    this.edits.clear();
    this.loaded = false;
    this.loadPromise = null;
    return this.load();
  }

  has(path: string): boolean {
    return this.edits.has(path);
  }

  crop(path: string): CropEdit | null {
    return this.edits.get(path)?.crop ?? null;
  }

  setCrop(path: string, crop: CropEdit | null): void {
    this.commit(path, { ...this.snapshot(path), crop });
  }

  styleMode(path: string): EditMode {
    return this.edits.get(path)?.styleMode ?? "global";
  }

  setStyleMode(path: string, mode: EditMode, initial: CustomStyleSettings | null = null): void {
    this.commit(path, {
      ...this.snapshot(path),
      styleMode: mode,
      style: mode === "custom" ? initial ?? this.snapshot(path).style : this.snapshot(path).style,
    });
  }

  style(path: string): CustomStyleSettings | null {
    return this.edits.get(path)?.style ?? null;
  }

  setStyle(path: string, style: CustomStyleSettings | null): void {
    this.commit(path, { ...this.snapshot(path), style });
  }

  frameMode(path: string): EditMode {
    return this.edits.get(path)?.frameMode ?? "global";
  }

  setFrameMode(path: string, mode: EditMode, initial: PhotoFrame | null = null): void {
    this.commit(path, {
      ...this.snapshot(path),
      frameMode: mode,
      frame: mode === "custom" ? initial ?? this.snapshot(path).frame : this.snapshot(path).frame,
    });
  }

  frame(path: string): PhotoFrame | null {
    return this.edits.get(path)?.frame ?? null;
  }

  setFrame(path: string, frame: PhotoFrame | null): void {
    this.commit(path, { ...this.snapshot(path), frame });
  }

  effect<K extends RowEffectId>(path: string, id: K): EffectSettingsMap[K] | null {
    return (this.edits.get(path)?.[id] as EffectSettingsMap[K] | null | undefined) ?? null;
  }

  setEffect(path: string, id: RowEffectId, settings: object | null): void {
    this.commit(path, { ...this.snapshot(path), [id]: this.meaningful(id, settings) });
  }

  flush(path: string): Promise<void> {
    return this.saves.flush(path);
  }

  async flushAll(): Promise<void> {
    if (this.loadPromise) await this.loadPromise;
    await this.saves.flushAll();
  }

  private adopt(row: PersistedPhotoEdit): void {
    const edit: PhotoEdit = {
      crop: row.crop ?? null,
      tone: this.meaningful("tone", row.tone),
      curve: this.meaningful("curve", row.curve),
      color: this.meaningful("color", row.color),
      styleMode: row.styleMode ?? "global",
      style: row.style ? this.normalizeStyle(row.style) : null,
      frameMode: row.frameMode ?? "global",
      frame: row.frame ? { ...row.frame } : null,
    };
    if (this.isEmpty(edit)) this.edits.delete(row.path);
    else this.edits.set(row.path, edit);
  }

  private meaningful<K extends RowEffectId>(id: K, settings: unknown): EffectSettingsMap[K] | null {
    if (!settings) return null;
    const normalized = this.catalog.normalize(id, settings);
    return this.catalog.isNeutral(id, normalized) ? null : normalized;
  }

  private snapshot(path: string): PhotoEdit {
    return (
      this.edits.get(path) ?? {
        crop: null,
        tone: null,
        curve: null,
        color: null,
        styleMode: "global",
        style: null,
        frameMode: "global",
        frame: null,
      }
    );
  }

  private isEmpty(edit: PhotoEdit): boolean {
    return (
      !edit.crop &&
      !edit.tone &&
      !edit.curve &&
      !edit.color &&
      (edit.styleMode ?? "global") === "global" &&
      !edit.style &&
      (edit.frameMode ?? "global") === "global" &&
      !edit.frame
    );
  }

  private normalizeStyle(style: CustomStyleSettings): CustomStyleSettings {
    const normalized = Object.fromEntries(
      this.catalog.ids.map((id) => [id, this.catalog.normalize(id, style[id])]),
    );
    return {
      ...normalized,
      enabled: style.enabled !== false,
      disabledEffects: Array.isArray(style.disabledEffects) ? style.disabledEffects : [],
    } as CustomStyleSettings;
  }

  private commit(path: string, next: PhotoEdit): void {
    if (this.isEmpty(next)) this.edits.delete(path);
    else this.edits.set(path, next);
    this.notify(path);
    this.saves.schedule(path);
  }

  private async save(path: string): Promise<void> {
    const edit = this.edits.get(path);
    if (edit) {
      await this.repository.setPhotoEdit({
        path,
        crop: edit.crop,
        tone: edit.tone,
        curve: edit.curve,
        color: edit.color,
        ...(edit.styleMode && edit.styleMode !== "global" ? { styleMode: edit.styleMode } : {}),
        ...(edit.style ? { style: edit.style } : {}),
        ...(edit.frameMode && edit.frameMode !== "global" ? { frameMode: edit.frameMode } : {}),
        ...(edit.frame ? { frame: edit.frame } : {}),
      });
    }
    else await this.repository.clearPhotoEdit(path);
  }
}
