export interface VideoViewHost {
  readonly path: string | null;
  readonly presenting: boolean;
  readonly autoplay: boolean;
  readonly isConnected: boolean;
  requestUpdate(): void;
}
