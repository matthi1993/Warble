import { html, type TemplateResult } from "lit";
import { toolCards } from "@app/editor";
import { renderEditFooter } from "./edit-footer-renderer";
import { renderFramePanel } from "./frame-panel-renderer";
import type { FullViewController } from "./full-view-controller";
import { renderSlideshowSettings } from "./slideshow-settings-renderer";

function renderEditTab(view: FullViewController): TemplateResult {
  const { editing } = view;
  const enabled = editing.editsEnabled;
  return html`
    <div class="edit-enable-row">
      <span>Edit ${enabled ? "enabled" : "disabled"}</span>
      <span class="edit-enable-actions">
        <pf-effect-toggle
          .disabled=${!enabled}
          label="editing"
          @effect-toggle=${() => editing.toggleEditsEnabled()}
        ></pf-effect-toggle>
        <button
          type="button"
          class="section-revert"
          title="Revert base edits"
          aria-label="Revert all base edits"
          ?disabled=${!editing.hasAnyBaseEdit()}
          @click=${() => editing.resetBase()}
        ><pf-icon name="rotate-ccw"></pf-icon></button>
      </span>
    </div>
    <div class=${enabled ? "edit-tool-stack" : "edit-tool-stack dim"}>
      ${editing.tools.map((tool) => toolCards.render(tool, editing.toolHost))}
    </div>
  `;
}

function renderEditPanel(view: FullViewController): TemplateResult {
  const tab = view.panel.activeEditTab;
  return html`
    <div class="edit-subtabs" role="tablist" aria-label="Edit sections">
      ${(["base", "style", "frame"] as const).map(
        (id) => html`<button
          type="button"
          role="tab"
          class="edit-subtab"
          aria-selected=${tab === id}
          @click=${() => view.panel.selectEditTab(id)}
        >${id === "base" ? "Base edit" : id.charAt(0).toUpperCase() + id.slice(1)}</button>`,
      )}
    </div>
    ${tab === "base"
      ? renderEditTab(view)
      : tab === "style"
        ? html`<pf-post-process-card .target=${view.stage.editTarget}></pf-post-process-card>`
        : renderFramePanel(view)}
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
