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
        <wa-checkbox
          .checked=${variants.saveOptions.includeStyle}
          @change=${(event: Event) =>
            variants.setSaveOption("includeStyle", (event.target as HTMLElementTagNameMap["wa-checkbox"]).checked)}
        >Apply current style</wa-checkbox>
        <wa-checkbox
          .checked=${variants.saveOptions.includeFrame}
          @change=${(event: Event) =>
            variants.setSaveOption("includeFrame", (event.target as HTMLElementTagNameMap["wa-checkbox"]).checked)}
        >Apply current frame</wa-checkbox>
        <div class="save-options-actions">
          <wa-button @click=${() => variants.cancelSave()}>Cancel</wa-button>
          <wa-button variant="brand" appearance="accent" @click=${() => void variants.confirmSave()}>
            Save
          </wa-button>
        </div>
      </section>
    </div>
  `;
}
