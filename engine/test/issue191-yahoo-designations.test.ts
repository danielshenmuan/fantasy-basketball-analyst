import { describe, expect, test } from "bun:test";
import { availabilityFromHost } from "../src/availability";

/** Issue #191: Yahoo's P (Probable), D (Doubtful) and OFS (Out For Season) used to be collapsed to a game-time decision. */
describe("#191 Yahoo designations reach the calculator", () => {
  test("out for season counts out for every week left", () => {
    const r = availabilityFromHost("OFS", undefined, "2026-12-17");
    expect(r.av).toMatchObject({ outFrom: "2026-12-17", returnDate: null });
    expect(r.flag).toContain("out for the season");
  });
  test("probable plays and is labelled", () => {
    const r = availabilityFromHost("PROBABLE", undefined, "2026-12-17");
    expect(r.av).toBeUndefined();
    expect(r.flag).toContain("Probable");
  });
  test("doubtful is flagged, not silently counted as a plain game-time decision", () => {
    const r = availabilityFromHost("DOUBTFUL", undefined, "2026-12-17");
    expect(r.flag).toContain("Doubtful");
  });
});
