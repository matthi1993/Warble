import { css } from "lit";

export const photoGridStyles = css`
  :host {
    display: flex;
    flex-direction: column;
    position: relative;
    height: 100%;
    min-height: 0;
    container-type: inline-size;
  }
  .grid-header {
    flex: 0 0 auto;
    z-index: 5;
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-3);
    padding: var(--pf-space-3) 0 var(--pf-space-3);
    margin-bottom: var(--pf-space-2);
    background: var(--pf-bg);
    border-bottom: 1px solid var(--pf-border);
  }
  .grid-body {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
  }
  /* The month scrubber is the scrollbar, so the native one is hidden. */
  .grid-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-anchor: none;
    padding: 0 16px 0 2px;
    scrollbar-width: none;
  }
  .grid-scroll::-webkit-scrollbar {
    display: none;
  }
  .virtual {
    position: relative;
  }
  .row {
    position: absolute;
    left: 0;
    right: 0;
  }
  pf-month-scrubber {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
  }
  :host([full-view-open]) .grid-header {
    display: none;
  }
  .header-row {
    display: flex;
    align-items: center;
    gap: var(--pf-space-3);
    flex-wrap: wrap;
  }
  .folder-heading {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex: 1 1 180px;
  }
  .folder-heading .count {
    padding-left: 2px;
  }
  .size-controls {
    display: inline-flex;
    align-items: center;
    gap: var(--pf-space-2);
    margin-left: auto;
    min-width: 150px;
  }
  .subfolder-toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--pf-space-2);
    flex: 0 0 auto;
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
    cursor: pointer;
    user-select: none;
  }
  .subfolder-toggle input {
    margin: 0;
    accent-color: var(--pf-accent);
    cursor: pointer;
  }
  .folder-title {
    margin: 0;
    font-family: var(--pf-font-serif);
    font-size: clamp(1.5rem, 3vw, 2rem);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--pf-text);
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .grid-header .label {
    font-family: var(--pf-font-serif);
    font-size: var(--pf-text-xs);
    color: var(--pf-text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    flex: 0 0 auto;
  }
  .grid-header pf-slider {
    flex: 0 1 110px;
    min-width: 65px;
  }
  .grid-header .count {
    flex: 0 0 auto;
    font-size: var(--pf-text-xs);
    color: var(--pf-text-muted);
    font-variant-numeric: tabular-nums;
  }
  .empty-filter {
    padding: var(--pf-space-4);
    color: var(--pf-text-muted);
    font-size: var(--pf-text-sm);
    text-align: center;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(var(--pf-grid-cols, 6), 1fr);
    gap: 0;
  }
  .month-heading {
    display: flex;
    align-items: center;
    width: 100%;
    height: 44px;
    box-sizing: border-box;
    gap: var(--pf-space-2);
    margin: 0;
    padding: 0 var(--pf-space-1);
    border: 0;
    background: transparent;
    color: var(--pf-text);
    text-align: left;
    cursor: pointer;
  }
  .month-heading:hover {
    color: var(--pf-accent);
  }
  .month-heading .month-title {
    font-family: var(--pf-font-serif);
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .month-heading .month-count {
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
  }
  .month-heading .month-chevron {
    margin-left: auto;
    font-size: var(--pf-text-sm);
    transition: transform var(--pf-transition);
  }
  .month-heading[aria-expanded="false"] .month-chevron {
    transform: rotate(-90deg);
  }
  @container (max-width: 430px) {
    .size-controls { width: 100%; margin-left: 0; }
    .subfolder-toggle { order: 2; }
    .grid-header { max-height: 55vh; overflow-y: auto; }
    pf-photo-filter-panel { flex: 0 0 auto; }
  }
`;
