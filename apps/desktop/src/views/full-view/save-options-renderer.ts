import { html, type TemplateResult } from "lit";
import type { FullViewController } from "./full-view-controller";

export function renderSaveOptions(view: FullViewController): TemplateResult | null {
  const { variants } = view;
  if (!variants.choosingSaveOptions) return null;
  return html`
    <div class="save-options-backdrop" role="presentation" @click=${(event: Event) => event.stopPropagation()}>
      <section
        class="save-options-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-options-title"
      >
        <h2 id="save-options-title">Save Variant</h2>
        <p>Choose which edit layers to include in the JPEG.</p>
        <label class="save-option">
          <input
            type="checkbox"
            .checked=${variants.saveOptions.includeStyle}
            @change=${(event: Event) =>
              variants.setSaveOption("includeStyle", (event.target as HTMLInputElement).checked)}
          />
          Apply current style
        </label>
        <label class="save-option">
          <input
            type="checkbox"
            .checked=${variants.saveOptions.includeFrame}
            @change=${(event: Event) =>
              variants.setSaveOption("includeFrame", (event.target as HTMLInputElement).checked)}
          />
          Apply current frame
        </label>
        <div class="save-options-actions">
          <button type="button" class="menu-trigger" @click=${() => variants.cancelSave()}>Cancel</button>
          <button type="button" class="menu-trigger primary" @click=${() => void variants.confirmSave()}>
            Save
          </button>
        </div>
      </section>
    </div>
  `;
}
