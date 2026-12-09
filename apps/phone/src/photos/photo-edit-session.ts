import type { Unsubscribe } from "@warble/core";
import type {
  EditingContext, EditorCanvas, EditTool, PhotoFrame, ToolCanvasOverrides, ToolHost,
} from "@warble/editing";
import { ALL_EDITS_TOGGLE } from "@warble/editing";
import type { EditorServices, FrameControls } from "@warble/ui/editor/index.ts";
import type { ViewSettingsController } from "./view-settings-controller";

export interface EditSessionView {
  /** Favorite id of the photo shown. */
  target(): string | null;
  canvas(): EditorCanvas | null;
  requestUpdate(): void;
}

/** The photo editor in the viewer: its tools, which one owns the canvas, and the frame choice. */
export class PhotoEditSession {
  readonly tools: EditTool[];
  readonly toolHost: ToolHost;
  private activeToolId: string | null = null;
  private subscriptions: Unsubscribe[] = [];

  constructor(
    private readonly view: EditSessionView,
    private readonly services: EditorServices,
    private readonly settings: ViewSettingsController,
  ) {
    const { editing, tools } = services;
    this.tools = tools.createTools("photo", editing);
    this.toolHost = {
      get editTarget() { return view.target(); },
      get canvas() { return view.canvas(); },
      requestUpdate: () => view.requestUpdate(),
      revealEditPanel: () => undefined,
      flushActiveEdit: () => this.flush(),
      setActiveTool: (toolId) => this.setActiveTool(toolId),
    };
  }

  private get editing(): EditingContext { return this.services.editing; }

  connect(): void {
    const update = () => this.view.requestUpdate();
    const { photoEdits, post, toggles } = this.editing;
    this.subscriptions = [photoEdits.subscribe(update), post.subscribe(update), toggles.subscribe(update)];
  }

  disconnect(): void {
    this.subscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
  }

  get editsEnabled(): boolean {
    return this.editing.toggles.isEnabled("photo", this.view.target(), ALL_EDITS_TOGGLE);
  }

  /** What the open tool needs from the canvas, such as the crop frame. */
  get overrides(): ToolCanvasOverrides {
    return this.tools.find((tool) => tool.id === this.activeToolId)?.applyToCanvas() ?? {};
  }

  /** Saves and closes the tool that owns the canvas; call before the shown photo changes. */
  deactivate(): void {
    const tool = this.tools.find((candidate) => candidate.id === this.activeToolId);
    tool?.deactivate(this.toolHost);
    this.setActiveTool(null);
  }

  syncFromStore(): void {
    const target = this.view.target();
    for (const tool of this.tools) tool.syncFromStore(target);
  }

  canvasCropChanged(): void {
    this.activeTool()?.onCanvasCropChange(this.toolHost);
  }

  canvasOrientationFlipped(): void {
    this.activeTool()?.onCanvasOrientationFlip(this.toolHost);
  }

  canvasHorizonDrawn(delta: number): void {
    if (Number.isFinite(delta)) this.activeTool()?.onCanvasHorizonLine(this.toolHost, delta);
  }

  /** A custom frame belongs to the photo; otherwise changes go to the frame all photos share. */
  frameControls(): FrameControls {
    const target = this.view.target();
    const { photoEdits } = this.editing;
    const { frameSize, frameColor, frameRadius } = this.settings.value;
    const global: PhotoFrame = { size: frameSize, color: frameColor, radius: frameRadius };
    const mode = target ? photoEdits.frameMode(target) : "global";
    const frame = target && mode === "custom" ? photoEdits.frame(target) ?? global : global;
    return {
      mode,
      frame,
      canCustomise: !!target,
      setMode: (next) => {
        if (!target) return;
        photoEdits.setFrameMode(target, next, next === "custom" && !photoEdits.frame(target) ? global : null);
        this.view.requestUpdate();
      },
      change: (patch) => {
        if (target && mode === "custom") {
          photoEdits.setFrame(target, { ...frame, ...patch });
          return;
        }
        this.settings.set({
          ...(patch.size !== undefined && { frameSize: patch.size as never }),
          ...(patch.color !== undefined && { frameColor: patch.color }),
          ...(patch.radius !== undefined && { frameRadius: patch.radius as never }),
        });
      },
    };
  }

  private activeTool(): EditTool | null {
    return this.tools.find((tool) => tool.id === this.activeToolId) ?? null;
  }

  private async flush(): Promise<void> {
    const target = this.view.target();
    if (target) await this.editing.photoEdits.flush(target);
  }

  private setActiveTool(toolId: string | null): void {
    if (this.activeToolId === toolId) return;
    this.activeToolId = toolId;
    this.view.requestUpdate();
  }
}
