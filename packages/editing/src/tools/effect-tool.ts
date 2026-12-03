import type { EffectId, EffectSettingsMap } from "@warble/render";
import { EditTool } from "./edit-tool";
import type { ToolHost } from "./tool-host";

/**
 * A tool that edits the settings of one registered effect. The tool id is the effect id,
 * so a new effect tool only has to declare its `id`.
 */
export abstract class EffectTool<K extends EffectId> extends EditTool {
  abstract readonly id: K;

  /** What the card shows: the Post value, or the photo's value with defaults when it has none. */
  value(host: ToolHost): EffectSettingsMap[K] {
    if (this.scope === "post") {
      const custom = host.editTarget ? this.context.photoEdits.style(host.editTarget) : null;
      if (host.editTarget && this.context.photoEdits.styleMode(host.editTarget) === "custom" && custom) {
        return custom[this.id];
      }
      return this.context.post.effect(this.id);
    }
    return this.stored(host.editTarget) ?? this.context.effects.defaults(this.id);
  }

  stored(target: string | null): EffectSettingsMap[K] | null {
    return target ? this.context.photoEdits.effect(target, this.id) : null;
  }

  change(host: ToolHost, settings: EffectSettingsMap[K]): void {
    if (this.scope === "post") {
      const path = host.editTarget;
      if (path && this.context.photoEdits.styleMode(path) === "custom") {
        const style = this.context.photoEdits.style(path);
        if (style) this.context.photoEdits.setStyle(path, { ...style, [this.id]: settings });
      } else {
        this.context.post.setEffect(this.id, settings);
      }
    } else if (host.editTarget) this.context.photoEdits.setEffect(host.editTarget, this.id, settings);
    host.requestUpdate();
  }

  canRevert(host: ToolHost): boolean {
    if (this.scope === "post" && this.context.photoEdits.styleMode(host.editTarget ?? "") === "custom") {
      return !this.context.effects.isNeutral(this.id, this.value(host));
    }
    if (this.scope === "post") return !this.context.effects.isNeutral(this.id, this.value(host));
    return host.editTarget ? this.hasEdits(host.editTarget) : false;
  }

  hasEdits(target: string): boolean {
    return this.context.photoEdits.hasEffect(target, this.id);
  }

  reset(host: ToolHost): void {
    if (this.scope === "post" && host.editTarget) {
      const path = host.editTarget;
      const style = this.context.photoEdits.style(path);
      if (this.context.photoEdits.styleMode(path) === "custom" && style) {
        this.context.photoEdits.setStyle(path, { ...style, [this.id]: this.context.effects.defaults(this.id) });
      } else {
        this.context.post.resetEffect(this.id);
      }
    } else if (this.scope === "post") this.context.post.resetEffect(this.id);
    else if (host.editTarget) this.context.photoEdits.setEffect(host.editTarget, this.id, null);
    host.requestUpdate();
  }

  serializeEdit(target: string): unknown | null {
    const settings = this.stored(target);
    return settings ? structuredClone(settings) : null;
  }

  applyEdit(host: ToolHost, data: unknown): void {
    if (this.scope !== "photo" || !host.editTarget) return;
    const settings = data == null ? null : structuredClone(data as EffectSettingsMap[K]);
    this.context.photoEdits.setEffect(host.editTarget, this.id, settings);
    host.requestUpdate();
  }
}
