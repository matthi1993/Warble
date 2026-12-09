import { describe, expect, it } from "vitest";
import { monthAtFraction, monthAtTop, trackFraction } from "../src/controls/month-scrub-math";

const sections = [
  { key: "2025-03", top: -300, height: 400 },
  { key: "2025-02", top: 100, height: 800 },
  { key: "2025-01", top: 900, height: 500 },
];

describe("month scrubber", () => {
  it("follows the last month that has reached the top of the viewport", () => {
    expect(monthAtTop(sections)).toEqual({ index: 0, progress: 0.75 });
    expect(monthAtTop([{ ...sections[0], top: -500 }, { ...sections[1], top: -20 }, sections[2]])?.index).toBe(1);
    expect(monthAtTop([])).toBeNull();
  });

  it("maps months to positions on the track and back", () => {
    expect(trackFraction(1, 0.5, 4)).toBe(0.375);
    expect(trackFraction(0, 0, 1)).toBe(0);
    expect(monthAtFraction(0.375, 4)).toBe(1);
    expect(monthAtFraction(1, 4)).toBe(3);
    expect(monthAtFraction(0, 4)).toBe(0);
  });
});
