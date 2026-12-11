import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@warble/ui/controls/pf-icon-button";
import "@warble/ui/icons/pf-icon";
import { contentTopbarStyles } from "./pf-content-topbar.styles";

@customElement("pf-content-topbar")
export class PfContentTopbar extends LitElement {
  static styles = contentTopbarStyles;

  @property({ attribute: false }) breadcrumb: string | null = null;
  @property({ type: Boolean }) showDetailToggle = false;
  @property({ type: Boolean }) detailOpen = false;
  /** Small screens always show the button; wider ones only while the sidebar is collapsed. */
  @property({ type: Boolean, reflect: true }) sidebarCollapsed = false;
  @property({ type: Boolean, reflect: true }) detailCollapsed = false;
  @property({ type: Boolean }) windowFullscreen = false;
  @property({ type: Boolean }) showWindowFullscreen = true;
  @property({ type: Boolean }) imageDisabled = false;

  private emit(name: string): void {
    this.dispatchEvent(new CustomEvent(name));
  }

  render() {
    return html`
      <nav class="content-topbar" aria-label="Current folder">
        <pf-icon-button class="sidebar-open-button" icon="panel-left-open" label="Show sidebar"
          @click=${() => this.emit("sidebar-toggle")}></pf-icon-button>
        <pf-icon name="folder"></pf-icon>
        <span>Library</span>
        ${this.breadcrumb
          ? html`<span class="breadcrumb-separator">›</span><span class="breadcrumb-current">${this.breadcrumb}</span>`
          : null}
        <span class="topbar-spacer"></span>
        <pf-icon-button neutral icon="image" label="Full image view (G)" ?disabled=${this.imageDisabled}
          @click=${() => this.emit("view-mode-toggle")}></pf-icon-button>
        ${this.showWindowFullscreen
          ? html`<pf-icon-button neutral icon=${this.windowFullscreen ? "minimize" : "maximize"}
              label=${this.windowFullscreen ? "Exit fullscreen (F)" : "Enter fullscreen (F)"}
              @click=${() => this.emit("toggle-window-fullscreen")}></pf-icon-button>`
          : null}
        <pf-icon-button class="detail-collapse-button" neutral
          icon=${this.detailCollapsed ? "panel-right-open" : "panel-right-close"}
          label=${this.detailCollapsed ? "Show details panel" : "Hide details panel"}
          @click=${() => this.emit("detail-collapse")}></pf-icon-button>
        ${this.showDetailToggle
          ? html`<button class="detail-toggle" type="button" aria-label="Photo details" aria-expanded=${this.detailOpen}
              @click=${() => this.emit("detail-toggle")}><pf-icon name="info"></pf-icon> Info</button>`
          : null}
      </nav>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-content-topbar": PfContentTopbar;
  }
}
