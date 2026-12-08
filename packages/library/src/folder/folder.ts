export interface Folder {
  id: string;
  path: string;
  name: string;
  children: Folder[];
  hidden?: boolean;
  /** True when this folder itself was hidden, excluding inherited parent visibility. */
  directHidden?: boolean;
  /** False when this device has not yet been granted access to the root. */
  available: boolean;
  scanning?: boolean;
}
