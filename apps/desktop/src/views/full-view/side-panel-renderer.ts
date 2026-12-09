import { html, type TemplateResult } from "lit";
import type { EditTab } from "@warble/ui/editor/index.ts";
import { renderEditFooter } from "./edit-footer-renderer";
import { frameControls } from "./frame-panel-renderer";
import type { FullViewController } from "./full-view-controller";
import { renderSlideshowSettings } from "./slideshow-settings-renderer";

function renderEditPanel(view: FullViewController): TemplateResult {
  const { editing } = view;
  return html`
    <pf-edit-tabs
      .tab=${view.panel.activeEditTab}
      .services=${view.editorServices}
      .tools=${[...editing.tools]}
      .toolHost=${editing.toolHost}
      .editsEnabled=${editing.editsEnabled}
      .target=${view.stage.editTarget}
      .frame=${frameControls(view)}
      @edit-tab-change=${(event: CustomEvent<EditTab>) => view.panel.selectEditTab(event.detail)}
    ></pf-edit-tabs>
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
