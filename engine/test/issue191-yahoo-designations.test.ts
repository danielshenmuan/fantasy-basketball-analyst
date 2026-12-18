import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput } from "../src";
import { availabilityFromHost } from "../src/availability";
import { mine, other, ref, snapshot } from "./daily-moves.fixture";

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

/** Issue #197, #215: a doubtful player on a roster counts 0% in the matchup (Daniel, Dec 18), a questionable one 50%. */
describe("#197 a doubtful roster player counts at reduced output", () => {
  const run = (tag: string | undefined) => {
    const roster = mine.map((i, n) => (n < 6 ? { ...ref(i), ...(tag ? { injury: tag } : {}) } : ref(i)));
    return analyzeLeague({ league: { teams: 12, roster_spots: 13, format: "h2h_each_category" }, as_of: "2026-11-25", roster,
      matchup: { lineup_slots: 10, opponent: other.map(ref), weeks: 400 } } as AnalyzeInput, snapshot) as { matchup: { categories: Record<string, number>; assumptions: string[] } };
  };
  test("his team does worse than with him healthy, and the notes say why", () => {
    const healthy = run(undefined), doubtful = run("DOUBTFUL");
    const sum = (r: typeof healthy) => Object.values(r.matchup.categories).reduce((a, b) => a + b, 0);
    expect(sum(doubtful)).toBeLessThan(sum(healthy));
    expect(JSON.stringify(doubtful)).toContain("Doubtful on the league page: counted at 0%");
  }, 60000);
  test("issue #215: in the matchup Doubtful counts 0% and Questionable 50%: healthy > Questionable > Doubtful", () => {
    const sum = (r: ReturnType<typeof run>) => Object.values(r.matchup.categories).reduce((a, b) => a + b, 0);
    const healthy = sum(run(undefined)), q = run("Q"), d = sum(run("DOUBTFUL"));
    expect(sum(q)).toBeLessThan(healthy);
    expect(d).toBeLessThan(sum(q));
    expect(JSON.stringify(q)).toContain("Questionable on the league page: counted at 50%");
    expect(sum(run("GTD"))).toBe(healthy); // a game-time decision still counts as playing
  }, 120000);
  test("probable does not change the number", () => {
    expect(run("PROBABLE").matchup.categories).toEqual(run(undefined).matchup.categories);
  }, 60000);
});
