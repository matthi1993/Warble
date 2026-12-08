export type HiddenItemKind = "photo" | "folder" | "album";

export interface HiddenBackend {
  setHidden(kind: HiddenItemKind, id: string, hidden: boolean): Promise<void>;
}
