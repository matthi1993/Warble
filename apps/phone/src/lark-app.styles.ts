import { css } from "lit";

export const larkAppStyles = css`
  :host {
    display: flex;
    flex-direction: column;
    height: 100%;
    color: var(--pf-text);
  }
  :host([scanning]) .shell { display: none; }
  .shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow-y: auto;
    padding: max(var(--pf-space-4), env(safe-area-inset-top)) var(--pf-space-5)
      max(var(--pf-space-5), env(safe-area-inset-bottom));
    gap: var(--pf-space-5);
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--pf-space-3);
  }
  header img {
    width: 36px;
    height: 36px;
    border-radius: 9px;
  }
  header h1 {
    font-family: var(--pf-font-serif);
    flex: 1;
    margin: 0;
    font-size: var(--pf-text-xl);
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--pf-border);
    background: var(--pf-surface);
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .pill i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--pf-text-subtle);
  }
  .pill[data-tone="good"] i { background: #22c55e; }
  .pill[data-tone="busy"] i { background: var(--pf-accent); }
  .pill[data-tone="warn"] i { background: var(--pf-warn); }
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-4);
    padding: var(--pf-space-5);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-lg);
    background: var(--pf-surface);
    box-shadow: var(--pf-shadow-sm);
  }
  .panel h2 {
    font-family: var(--pf-font-serif);
    margin: 0;
    font-size: 1.6rem;
    line-height: 1.15;
    letter-spacing: -0.02em;
  }
  .panel h3 {
    font-family: var(--pf-font-serif);
    margin: 0;
    font-size: var(--pf-text-lg);
  }
  .panel p {
    margin: 0;
    color: var(--pf-text-muted);
  }
  .panel p.hint {
    font-size: var(--pf-text-sm);
    color: var(--pf-text-subtle);
  }
  .progress {
    height: 6px;
    border-radius: 999px;
    background: var(--pf-surface-2);
    overflow: hidden;
  }
  .progress i {
    display: block;
    height: 100%;
    background: var(--pf-accent);
    transition: width 200ms ease;
  }
  dl {
    margin: 0;
    display: grid;
    gap: var(--pf-space-2);
  }
  .actions {
    display: grid;
    gap: var(--pf-space-3);
  }
  .notice {
    display: flex;
    align-items: flex-start;
    gap: var(--pf-space-3);
    padding: var(--pf-space-3) var(--pf-space-4);
    border-radius: var(--pf-radius-md);
    border: 1px solid var(--pf-border);
    background: var(--pf-surface-2);
    color: var(--pf-text);
    font-size: var(--pf-text-sm);
  }
  .notice pf-icon {
    flex: 0 0 auto;
    margin-top: 2px;
    color: var(--pf-warn);
  }
  .notice span { flex: 1; }
  .notice button {
    border: 0;
    background: transparent;
    color: var(--pf-accent);
    font: inherit;
    font-weight: 600;
    padding: 0;
  }
  footer {
    margin-top: auto;
    text-align: center;
    color: var(--pf-text-subtle);
    font-size: var(--pf-text-xs);
  }
`;
