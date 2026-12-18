import { describe, expect, test } from "bun:test";
import { availabilityFromHost } from "../src/availability";
import { GTD_TAGS } from "../src/gtd";
import { parsePlayer } from "../src/yahoo/vendor/reader";
import { injuryTag, toPlayerRef } from "../src/yahoo/map";

// Issue #191: Yahoo sends O, OFS, P, Q, D as separate codes (live API, Dec 17). They must not be collapsed into GTD.
const yahoo = (status: string, status_full: string) =>
  parsePlayer({ player_key: "478.p.1", name: { full: "Test Player" }, editorial_team_abbr: "BOS", eligible_positions: { position: ["PG"] }, status, status_full });
const asOf = "2026-12-17";

describe("issue #191: Yahoo injury designations", () => {
  test("each code becomes its own tag", () => {
    expect(injuryTag(yahoo("P", "Probable"))).toBe("P");
    expect(injuryTag(yahoo("Q", "Questionable"))).toBe("Q");
    expect(injuryTag(yahoo("D", "Doubtful"))).toBe("D");
    expect(injuryTag(yahoo("O", "Out"))).toBe("OUT");
    expect(injuryTag(yahoo("OFS", "Out For Season"))).toBe("OFS");
    expect(injuryTag(yahoo("NA", "Not Active"))).toBe("NA");
    expect(injuryTag(yahoo("", ""))).toBeUndefined();
  });

  test("OFS is counted out for the season, not as playing", () => {
    const ref = toPlayerRef(yahoo("OFS", "Out For Season"));
    expect(ref.injury).toBe("OFS");
    const r = availabilityFromHost(ref.injury, undefined, asOf);
    expect(r.av).toEqual({ outFrom: asOf, returnDate: null });
  });

  test("P plays with no game-time check", () => {
    expect(availabilityFromHost("P", undefined, asOf)).toEqual({});
    expect(GTD_TAGS.has("P")).toBe(false);
  });

  test("D is a game-time decision, shown as D", () => {
    const r = availabilityFromHost("D", undefined, asOf);
    expect(r.av).toBeUndefined();
    expect(r.flag).toStartWith("D:");
    expect(GTD_TAGS.has("D")).toBe(true);
  });

  test("Yahoo's own words are kept for the answer", () => {
    const ref = toPlayerRef(yahoo("D", "Doubtful"));
    expect(ref.yahoo_status).toBe("D");
    expect(ref.yahoo_status_full).toBe("Doubtful");
  });
});
