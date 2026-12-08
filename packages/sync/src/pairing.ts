import type { PairingPayload } from "./types";

const PREFIX = "warble-sync:";
const INVALID = "This QR code is not a Warble pairing code.";

export function createPairingUrl(payload: PairingPayload): string {
  const encoded = btoa(JSON.stringify(payload))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${PREFIX}${encoded}`;
}

/** Parses a scanned code. Accepts the original single-endpoint v1 format too. */
export function parsePairingPayload(value: string): PairingPayload {
  const parsed = decode(value.trim());
  if (!isRecord(parsed) || typeof parsed.pairingId !== "string" || typeof parsed.secret !== "string") {
    throw new Error(INVALID);
  }
  const endpoints = parsed.version === 1 ? [parsed.endpoint]
    : parsed.version === 2 && Array.isArray(parsed.endpoints) ? parsed.endpoints : null;
  if (!endpoints || endpoints.length === 0 || !endpoints.every(isHttpUrl)) throw new Error(INVALID);
  return { version: 2, endpoints, pairingId: parsed.pairingId, secret: parsed.secret };
}

function decode(value: string): unknown {
  if (!value.startsWith(PREFIX)) throw new Error(INVALID);
  const encoded = value.slice(PREFIX.length);
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  try {
    return JSON.parse(atob(padded));
  } catch {
    throw new Error(INVALID);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
