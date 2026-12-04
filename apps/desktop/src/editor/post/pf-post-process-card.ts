import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { app } from "@app/composition/app";
import "@warble/ui/controls/pf-effect-toggle";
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
      <div class="mode-row" role="group" aria-label="Style scope">
        <button
          type="button"
          class="mode-button"
          aria-pressed=${mode === "global"}
          @click=${() => this.controller.setMode("global")}
        >Global</button>
        <button
          type="button"
          class="mode-button"
          aria-pressed=${mode === "custom"}
          ?disabled=${!this.target}
          @click=${() => this.controller.setMode("custom")}
        >Custom</button>
      </div>
      <div class="enable-row">
        <span class="label">${mode === "global" ? "Global" : "Custom"} style ${enabled ? "enabled" : "disabled"}</span>
        <span class="enable-actions">
          <pf-effect-toggle
            .disabled=${!enabled}
            label="style"
            @effect-toggle=${() => this.controller.toggleEnabled()}
          ></pf-effect-toggle>
          <button
            class="revert-button"
            type="button"
            title="Revert style edits"
            aria-label="Revert all style edits"
            ?disabled=${!this.controller.hasChanges()}
            @click=${() => this.controller.reset()}
          ><pf-icon name="rotate-ccw"></pf-icon></button>
        </span>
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
