import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { EditTool, ToolHost } from "@warble/editing";
import type { EditorServices } from "./editor-services";
import { editPanelStyles } from "./edit-panel.styles";
import type { FrameControls } from "./frame/frame-controls";
import "./frame/pf-frame-card";
import "./post/pf-post-process-card";
import { toolCards } from "./tool-cards";

export type EditTab = "base" | "style" | "frame";

/**
 * The editing panel: the photo's own tools, the global or custom style with
 * its presets, and the frame. The host owns which tab is open.
 */
@customElement("pf-edit-tabs")
export class PfEditTabs extends LitElement {
  static styles = editPanelStyles;

  @property({ type: String })
  tab: EditTab = "base";

  @property({ attribute: false })
  services!: EditorServices;

  @property({ attribute: false })
  tools: readonly EditTool[] = [];

  @property({ attribute: false })
  toolHost!: ToolHost;

  /** False dims the tools, as when the photo's edits are switched off. */
  @property({ type: Boolean })
  editsEnabled = true;

  @property({ type: String })
  target: string | null = null;

  @property({ attribute: false })
  frame!: FrameControls;

  render() {
    return html`
      <wa-tab-group
        class="edit-subtabs"
        active=${this.tab}
        @wa-tab-show=${(event: CustomEvent<{ name: EditTab }>) => {
          event.stopPropagation();
          this.dispatchEvent(new CustomEvent("edit-tab-change", { detail: event.detail.name, bubbles: true, composed: true }));
        }}
      >
        <wa-tab panel="base">Edit</wa-tab>
        <wa-tab panel="style">Style</wa-tab>
        <wa-tab panel="frame">Frame</wa-tab>
        <wa-tab-panel name="base" ?active=${this.tab === "base"}>
          <div class=${this.editsEnabled ? "edit-tool-stack" : "edit-tool-stack dim"}>
            ${this.tools.map((tool) => toolCards.render(tool, this.toolHost))}
          </div>
        </wa-tab-panel>
        <wa-tab-panel name="style" ?active=${this.tab === "style"}>
          <pf-post-process-card .services=${this.services} .target=${this.target}></pf-post-process-card>
        </wa-tab-panel>
        <wa-tab-panel name="frame" ?active=${this.tab === "frame"}>
          <pf-frame-card .controls=${this.frame}></pf-frame-card>
        </wa-tab-panel>
      </wa-tab-group>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-edit-tabs": PfEditTabs;
  }
}
