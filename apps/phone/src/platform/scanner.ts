import { onBackButtonPress } from "@tauri-apps/api/app";
import {
  Format, cancel, checkPermissions, openAppSettings, requestPermissions, scan,
} from "@tauri-apps/plugin-barcode-scanner";

export class CameraPermissionError extends Error {
  constructor() {
    super("Camera access is needed to scan the pairing code.");
    this.name = "CameraPermissionError";
  }
}

/**
 * Opens the camera behind the (transparent) webview and resolves with the
 * scanned text, or null when the user cancelled.
 */
export async function scanQrCode(): Promise<string | null> {
  let permission = await checkPermissions();
  if (permission !== "granted") permission = await requestPermissions();
  if (permission !== "granted") throw new CameraPermissionError();
  try {
    const result = await scan({ windowed: true, formats: [Format.QRCode] });
    return result?.content ?? null;
  } catch (error) {
    if (/cancel/i.test(String(error))) return null;
    throw error;
  }
}

export async function cancelScan(): Promise<void> {
  await cancel().catch(() => undefined);
}

export async function openCameraSettings(): Promise<void> {
  await openAppSettings();
}

/** Android back button; returns an unsubscribe function. */
export async function onBack(handler: () => void): Promise<() => void> {
  try {
    const listener = await onBackButtonPress(() => handler());
    return () => void listener.unregister();
  } catch {
    return () => undefined;
  }
}
