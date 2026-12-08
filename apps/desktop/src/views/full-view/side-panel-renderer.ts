import { html, type TemplateResult } from "lit";
import { toolCards } from "@app/editor";
import { renderEditFooter } from "./edit-footer-renderer";
import { renderFramePanel } from "./frame-panel-renderer";
import type { FullViewController } from "./full-view-controller";
import { renderSlideshowSettings } from "./slideshow-settings-renderer";

function renderEditTab(view: FullViewController): TemplateResult {
  const { editing } = view;
  return html`
    <div class=${editing.editsEnabled ? "edit-tool-stack" : "edit-tool-stack dim"}>
      ${editing.tools.map((tool) => toolCards.render(tool, editing.toolHost))}
    </div>
  `;
}

function renderEditPanel(view: FullViewController): TemplateResult {
  const tab = view.panel.activeEditTab;
  return html`
    <wa-tab-group
      class="edit-subtabs"
      active=${tab}
      @wa-tab-show=${(event: CustomEvent<{ name: "base" | "style" | "frame" }>) =>
        view.panel.selectEditTab(event.detail.name)}
    >
      <wa-tab panel="base">Edit</wa-tab>
      <wa-tab panel="style">Style</wa-tab>
      <wa-tab panel="frame">Frame</wa-tab>
      <wa-tab-panel name="base" ?active=${tab === "base"}>${renderEditTab(view)}</wa-tab-panel>
      <wa-tab-panel name="style" ?active=${tab === "style"}>
        <pf-post-process-card .target=${view.stage.editTarget}></pf-post-process-card>
      </wa-tab-panel>
      <wa-tab-panel name="frame" ?active=${tab === "frame"}>${renderFramePanel(view)}</wa-tab-panel>
    </wa-tab-group>
  `;
}

function renderTabContent(view: FullViewController): TemplateResult | null {
  switch (view.panel.activeTab) {
    case "info":
      return html`<pf-info-card .exif=${view.exif.exif} ?open=${true}></pf-info-card>`;
    case "edit":
      return renderEditPanel(view);
    case "slideshow":
      return renderSlideshowSettings(view);
    default:
      return null;
  }
}

export function renderSidePanel(view: FullViewController): TemplateResult {
  return html`
    <pf-edit-side-panel
      aria-label="Edit panel"
      @click=${(event: Event) => event.stopPropagation()}
      @slider-interaction-start=${() => view.canvas()?.beginEditInteraction()}
      @slider-interaction-end=${() => view.canvas()?.endEditInteraction()}
    >
      ${renderTabContent(view)}
      ${view.panel.activeTab === "edit" ? renderEditFooter(view) : null}
    </pf-edit-side-panel>
  `;
}
