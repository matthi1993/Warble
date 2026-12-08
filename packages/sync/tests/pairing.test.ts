import { describe, expect, it } from "vitest";
import { createPairingUrl, parsePairingPayload } from "../src/pairing";

const payload = {
  version: 2 as const,
  endpoints: ["http://192.168.1.25:49152", "http://10.0.0.4:49152"],
  pairingId: "pairing-id",
  secret: "pairing-secret",
};

describe("pairing payloads", () => {
  it("round trips a QR payload", () => {
    expect(parsePairingPayload(createPairingUrl(payload))).toEqual(payload);
  });

  it("upgrades the single-endpoint v1 format", () => {
    const v1 = btoa(JSON.stringify({ version: 1, endpoint: "http://192.168.1.25:49152", pairingId: "p", secret: "s" }));
    expect(parsePairingPayload(`warble-sync:${v1}`).endpoints).toEqual(["http://192.168.1.25:49152"]);
  });

  it("rejects unrelated or corrupt QR codes with a readable message", () => {
    expect(() => parsePairingPayload("https://example.com")).toThrow("not a Warble pairing code");
    expect(() => parsePairingPayload("warble-sync:!!!")).toThrow("not a Warble pairing code");
    expect(() => parsePairingPayload(createPairingUrl({ ...payload, endpoints: [] }))).toThrow();
  });
});
