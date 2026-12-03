import {
  BASE_TONE_TOGGLE,
  DYNAMIC_RANGE_TOGGLE,
  type CustomStyleSettings,
  type EditingContext,
  type EditMode,
  type EditTool,
  type ToolHost,
  type ToolRegistry,
} from "@warble/editing";

export interface PostPanelHost {
  requestUpdate(): void;
}

/** The Post panel edits the global settings with the same tools as a photo, without a photo or a canvas. */
export class PostPanelController {
  readonly tools: EditTool[];
  readonly toolHost: ToolHost;

  private stopListening: Array<() => void> = [];

  constructor(
    private readonly host: PostPanelHost,
    private readonly editing: EditingContext,
    toolRegistry: ToolRegistry,
    private readonly target: () => string | null,
  ) {
    this.tools = toolRegistry.createTools("post", editing);
    this.toolHost = {
      get editTarget(): string | null {
        return target();
      },
      canvas: null,
      requestUpdate: () => host.requestUpdate(),
      revealEditPanel: () => undefined,
      flushActiveEdit: () => undefined,
      setActiveTool: () => undefined,
    };
  }

  get enabled(): boolean {
    const path = this.target();
    return this.mode === "custom" && path
      ? this.editing.photoEdits.styleEnabled(path)
      : this.editing.post.enabled;
  }

  get mode(): EditMode {
    const path = this.target();
    return path ? this.editing.photoEdits.styleMode(path) : "global";
  }

  setMode(mode: EditMode): void {
    const path = this.target();
    if (!path || mode === this.mode) return;
    const initial =
      mode === "custom" && !this.editing.photoEdits.style(path) ? this.initialCustomStyle() : null;
    this.editing.photoEdits.setStyleMode(path, mode, initial);
    this.host.requestUpdate();
  }

  toggleEnabled(): void {
    const path = this.target();
    const style = path ? this.editing.photoEdits.style(path) : null;
    if (this.mode === "custom" && path && style) {
      this.editing.photoEdits.setStyle(path, { ...style, enabled: !style.enabled });
    } else {
      this.editing.post.setEnabled(!this.enabled);
    }
  }

  hasChanges(): boolean {
    const path = this.target();
    if (this.mode === "custom" && path) {
      const style = this.editing.photoEdits.style(path);
      return (
        !!style &&
        (!style.enabled ||
          style.disabledEffects.length > 0 ||
          this.editing.effects.ids.some((id) => !this.editing.effects.isNeutral(id, style[id])))
      );
    }
    return (
      !this.editing.post.enabled ||
      this.editing.effects.ids.some(
        (id) =>
          !this.editing.effects.isNeutral(id, this.editing.post.effect(id)) ||
          !this.editing.toggles.isEnabled("post", null, id),
      )
    );
  }

  reset(): void {
    const path = this.target();
    if (this.mode === "custom" && path) {
      this.editing.photoEdits.setStyle(path, this.initialCustomStyle(true));
    } else {
      this.editing.post.reset();
      for (const id of [...this.editing.effects.ids, BASE_TONE_TOGGLE, DYNAMIC_RANGE_TOGGLE]) {
        this.editing.toggles.setEnabled("post", null, id, true);
      }
    }
    this.host.requestUpdate();
  }

  connect(): void {
    const update = () => this.host.requestUpdate();
    this.stopListening = [
      this.editing.post.subscribe(update),
      this.editing.photoEdits.subscribe(update),
      this.editing.toggles.subscribe(update),
    ];
  }

  disconnect(): void {
    for (const stop of this.stopListening) stop();
    this.stopListening = [];
  }

  private initialCustomStyle(neutral = false): CustomStyleSettings {
    const disabled = neutral
      ? []
      : [...this.editing.effects.ids, BASE_TONE_TOGGLE, DYNAMIC_RANGE_TOGGLE].filter(
          (id) => !this.editing.toggles.isEnabled("post", null, id),
        );
    return {
      ...(neutral ? this.editing.photoEdits.neutralStyle() : structuredClone(this.editing.post.committed)),
      disabledEffects: neutral ? [] : disabled,
    };
  }
}
