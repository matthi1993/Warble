import { css } from "lit";

export const videoViewStyles = css`
  :host {
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    background: var(--video-background, #000);
  }
  .proof {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    padding: var(--proof-size);
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    min-height: 0;
    touch-action: pan-y;
  }
  .frame {
    box-sizing: border-box;
    max-width: 100%;
    max-height: 100%;
    padding: var(--frame-size);
    background: var(--frame-color);
    border-radius: var(--frame-radius);
    overflow: hidden;
    display: flex;
    min-width: 0;
    min-height: 0;
  }
  video {
    display: block;
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: var(--frame-radius);
    background: #000 center / contain no-repeat;
  }
  /* Kept in layout so it can be sized and decode its first frame, but not painted yet. */
  .frame.pending {
    visibility: hidden;
  }
  .proof.fits .frame {
    width: var(--fitted-width, auto);
    height: var(--fitted-height, auto);
    flex: 0 0 auto;
  }
  .proof.fills, .proof.fills .frame {
    width: 100%;
    height: 100%;
  }
  .proof.fills video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    background-size: cover;
  }
  .error { color: #ff8080; padding: 1rem; }
  .missing {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--pf-space-3, 12px);
    color: var(--pf-text-muted);
    font-size: var(--pf-text-sm);
  }
  .missing pf-icon {
    font-size: 3rem;
  }
`;
