import { css } from "lit";

export const pairingDialogStyles = css`
  :host { display: contents; }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgb(0 0 0 / 0.55);
  }
  .dialog {
    width: min(420px, 100%);
    padding: 28px;
    border: 1px solid var(--pf-border);
    border-radius: 18px;
    background: var(--pf-surface);
    box-shadow: 0 24px 70px rgb(0 0 0 / 0.35);
    text-align: center;
  }
  h2 { margin: 0 0 8px; font-family: var(--pf-font-serif); }
  p { margin: 0 0 20px; color: var(--pf-text-muted); line-height: 1.5; }
  img { width: 260px; height: 260px; max-width: 100%; border-radius: 12px; background: white; }
  pf-button { display: block; margin-top: 20px; }
`;
