import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { app } from "@app/composition/app";
import { toolCards } from "../tool-cards";
import "./pf-post-presets-card";
import { postProcessCardStyles } from "./pf-post-process-card.styles";
import { PostPanelController } from "./post-panel-controller";

@customElement("pf-post-process-card")
export class PfPostProcessCard extends LitElement {
  static styles = postProcessCardStyles;

  @property({ type: String })
  target: string | null = null;

  private readonly controller = new PostPanelController(this, app.editing, app.tools, () => this.target);

  connectedCallback(): void {
    super.connectedCallback();
    this.controller.connect();
  }

  disconnectedCallback(): void {
    this.controller.disconnect();
    super.disconnectedCallback();
  }

  render() {
    const { enabled, mode, tools, toolHost } = this.controller;
    return html`
      <div class="mode-row">
        <span>${mode === "custom" ? "Custom style for this photo" : "Global style"}</span>
        <wa-switch
          size="s"
          .checked=${mode === "custom"}
          ?disabled=${!this.target}
          @change=${() => this.controller.setMode(mode === "custom" ? "global" : "custom")}
        >Custom</wa-switch>
      </div>
      <pf-post-presets-card .target=${this.target}></pf-post-presets-card>
      <div class=${enabled ? "stack" : "stack dim"}>${tools.map((tool) => toolCards.render(tool, toolHost))}</div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-post-process-card": PfPostProcessCard;
  }
}
