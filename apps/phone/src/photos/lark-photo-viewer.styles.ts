import { css } from "lit";

export const photoViewerStyles = css`
  :host {
    position: fixed;
    inset: 0;
    z-index: 10;
    display: block;
    background: #000;
    color: #fff;
  }
  pf-image-canvas {
    position: absolute;
    inset: 0;
  }
  .slideshow-overlay {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: none;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .bar {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    z-index: 2;
    background: rgb(0 0 0 / 55%);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
  }
  .bar[hidden] { display: none; }
  .top {
    top: 0;
    align-items: center;
    gap: var(--pf-space-2);
    padding: max(var(--pf-space-2), env(safe-area-inset-top)) var(--pf-space-3) var(--pf-space-2);
  }
  .bottom {
    bottom: 0;
    flex-direction: column;
    padding: var(--pf-space-2) var(--pf-space-3) max(var(--pf-space-2), env(safe-area-inset-bottom));
  }
  button {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
  }
  .icon pf-icon { width: 24px; height: 24px; }
  .title {
    display: grid;
    min-width: 0;
  }
  .title strong {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: var(--pf-text-sm);
  }
  .title small { color: rgb(255 255 255 / 65%); font-size: var(--pf-text-xs); }
  .tabs {
    display: flex;
    justify-content: space-around;
  }
  .tabs button {
    display: grid;
    justify-items: center;
    gap: 2px;
    min-width: 88px;
    padding: var(--pf-space-2);
    border-radius: var(--pf-radius-md);
    font-size: var(--pf-text-xs);
    color: rgb(255 255 255 / 75%);
  }
  .tabs button[aria-pressed="true"] { color: #fff; background: rgb(255 255 255 / 12%); }
  .tabs pf-icon { width: 22px; height: 22px; }
  .sheet {
    display: grid;
    gap: var(--pf-space-4);
    max-height: 52vh;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--pf-space-3) var(--pf-space-2) var(--pf-space-4);
  }
  .hint { margin: 0; font-size: var(--pf-text-xs); color: rgb(255 255 255 / 65%); }
  .group { display: grid; gap: var(--pf-space-2); }
  .group-label {
    font-size: var(--pf-text-xs);
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: rgb(255 255 255 / 60%);
  }
  .options { display: flex; flex-wrap: wrap; gap: var(--pf-space-2); }
  .options button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 0 var(--pf-space-3);
    border: 1px solid rgb(255 255 255 / 25%);
    border-radius: 999px;
    font-size: var(--pf-text-sm);
  }
  .options button[aria-pressed="true"] { background: #fff; color: #000; border-color: #fff; }
  .options.presets button { display: grid; justify-items: start; border-radius: var(--pf-radius-md); }
  .options.presets small { font-size: 10px; opacity: 0.65; }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 1px solid rgb(128 128 128 / 60%);
  }
`;
