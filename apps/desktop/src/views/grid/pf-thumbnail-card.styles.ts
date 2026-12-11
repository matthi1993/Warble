import { css } from "lit";

export const thumbnailCardStyles = css`
  :host {
    display: block;
    width: 100%;
  }
  .card {
    position: relative;
    box-sizing: border-box;
    width: 100%;
    aspect-ratio: 1;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0;
    border-radius: 0;
    background: var(--pf-surface-2);
    border: 1px solid var(--pf-border);
    cursor: pointer;
    user-select: none;
    -webkit-touch-callout: none;
    touch-action: pan-y;
    transition: border-color var(--pf-transition), box-shadow var(--pf-transition),
      transform var(--pf-transition);
  }
  .card:hover {
    border-color: var(--pf-accent);
  }
  :host([selected]) .card {
    border-color: var(--pf-accent);
  }
  :host([selected]) .card::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 0;
    border: 3px solid var(--pf-accent);
    pointer-events: none;
  }
  .indicators {
    position: absolute;
    left: 0;
    bottom: 0;
    padding: 6px;
    z-index: 0;
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .analysis-dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #f58a1f;
  }
  .hidden-indicator {
    width: 18px;
    height: 18px;
    padding: 2px;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
  }
  /* A square of the cell width, so the grid's column count drives the thumbnail size. */
  .thumb {
    width: 100%;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--pf-bg);
    overflow: hidden;
    position: relative;
    color: var(--pf-text-subtle);
  }
  .thumb img,
  .thumb canvas {
    width: 105%;
    height: 105%;
    display: block;
  }
  .thumb img {
    object-fit: cover;
    -webkit-user-drag: none;
  }
  .thumb video {
    width: 105%;
    height: 105%;
    object-fit: cover;
    pointer-events: none;
  }
  .placeholder {
    font-size: 1.25rem;
    color: var(--pf-text-subtle);
  }
  .filename {
    font-size: var(--pf-text-xs);
    color: var(--pf-text);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 6px 3px 2px;
  }
  .error {
    display: inline-flex;
    align-items: center;
    gap: var(--pf-space-1);
    font-size: 3rem;
    color: var(--pf-text-muted);
    padding: var(--pf-space-1);
    text-align: center;
  }
  .corner-overlays {
    position: absolute;
    top: 5px;
    right: 5px;
    max-width: calc(100% - 10px);
    z-index: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    pointer-events: none;
  }
  .source-warning {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border-radius: 4px;
    color: #a3a3a3;
    background: rgba(0, 0, 0, 0.75);
    font-size: var(--pf-text-xs);
  }
  .source-warning pf-icon {
    font-size: 1.25rem;
  }
  .badge {
    display: flex;
    gap: 2px;
    pointer-events: none;
  }
  .badge span {
    background: rgba(0, 0, 0, 0.65);
    color: #fff;
    font-size: 0.6rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    padding: 1px 5px;
    border-radius: 999px;
    text-transform: uppercase;
  }
  .badge span.variants {
    background: var(--pf-accent);
    text-transform: none;
  }
`;
