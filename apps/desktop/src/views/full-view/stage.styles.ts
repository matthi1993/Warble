import { css } from "lit";

export const stageStyles = css`
  .stage {
    flex: 1;
    position: relative;
    overflow: hidden;
    background: var(--pf-fv-bg, #000);
    min-height: 0;
  }
  .stage-row {
    flex: 1;
    display: flex;
    min-height: 0;
    min-width: 0;
    position: relative;
  }
  :host([immersive]) .stage-row {
    position: absolute;
    inset: 0;
  }
  pf-image-canvas, pf-video-view {
    position: absolute;
    inset: 0;
  }
  .hidden-indicator {
    position: absolute;
    z-index: 12;
    left: 16px;
    bottom: 16px;
    width: 22px;
    height: 22px;
    padding: 4px;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
  }
  .live-toggle {
    position: absolute;
    z-index: 4;
    left: 16px;
    top: 16px;
    border: 1px solid var(--pf-border-strong);
    border-radius: var(--pf-radius-md);
    padding: 8px 12px;
    background: var(--pf-surface-2);
    color: var(--pf-text);
    cursor: pointer;
  }
  .slideshow-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: none;
    pointer-events: none;
    z-index: 2;
  }
  .fv-rating-overlay {
    position: absolute;
    inset: 0;
    z-index: 11;
    pointer-events: none;
  }
  :host([immersive][controls-hidden]) .fv-rating-overlay {
    visibility: hidden;
  }
  .face-box {
    position: absolute;
    z-index: 13;
    border: 2px solid #fff;
    border-radius: 3px;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.72), 0 1px 7px rgba(0, 0, 0, 0.45);
    pointer-events: none;
  }
  .face-delete,
  .face-edit {
    position: absolute;
    top: -13px;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 5px;
    border: 0;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.8);
    color: #fff;
    cursor: pointer;
    pointer-events: auto;
  }
  .face-delete { left: -13px; }
  .face-edit { right: -13px; }
  .face-delete:hover { background: #a32222; }
  .face-edit:hover { background: var(--pf-accent, #4a90e2); }
  .face-name {
    position: absolute;
    right: 0;
    bottom: 0;
    max-width: calc(100% - 8px);
    padding: 3px 7px;
    overflow: hidden;
    border-radius: var(--pf-radius-sm);
    background: rgba(0, 0, 0, 0.8);
    color: #fff;
    font-size: var(--pf-text-xs);
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .face-person-select {
    position: absolute;
    z-index: 1;
    top: 12px;
    right: 0;
    min-width: 150px;
    max-width: 240px;
    padding: 5px;
    border: 1px solid var(--pf-border-strong);
    border-radius: var(--pf-radius-sm);
    background: var(--pf-surface);
    color: var(--pf-text);
    pointer-events: auto;
  }
`;
