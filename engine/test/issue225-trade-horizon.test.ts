import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { day, EARLY, LATE, mine, other, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/**
 * Issue #225: a trade is valued per week over the rest of the regular season, starting the next fantasy week after `as_of`.
 * The week under way (and any past week) is left out, and so are the fantasy playoff weeks (Daniel, Dec 18).
 * Fixture schedule: 20 weeks from Mon 2026-11-23 to Sun 2027-04-11; data dated Mon Nov 23.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 140; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const league = { teams: 14, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const, playoffs: { first_week: "2027-03-08" } };
const run = (asOf: string, lg: object = {}, snap: Snapshot = snapshot) => (analyzeLeague({
  league: { ...league, ...lg }, roster: mine.map(ref), as_of: asOf,
  trade: { weeks: 300, lineup_slots: 10, give: [ref(starters[9]!)], get: [ref(lateBench[0]!)], other_roster: other.map(ref) },
} as unknown as AnalyzeInput, snap) as { trade: TradeOutput }).trade;

describe("issue #225: trade horizon from the next week, regular season only", () => {
  test("as_of on a Friday (Dec 4): starts Mon Dec 7; the week of Nov 30 and before are left out", () => {
    // Data from the Monday before (the nightly file can lag): the week of Nov 30 must still be left out.
    const t = run(day(11), {}, { ...snapshot, generated_at: `${day(7)}T12:00:00Z` });
    expect(t.horizon).toBe("rest_of_season");
    expect(t.weeks_used[0]).toBe("2026-12-07");
    expect(t.weeks_used).not.toContain("2026-11-30");
    expect(t.next_weeks!.weeks_used[0]).toBe("2026-12-07");
    expect(t.horizon_span).toEqual({ start: "2026-12-07", end: "2027-03-07" });
    expect(t.weeks_used.length).toBe(13);
    expect(t.card!.headline.label).toBe("per week, Dec 7 - Mar 7");
    expect(t.assumptions.join(" ")).toContain("left from the next week, Dec 7 to Mar 7 (the week under way is left out, and so are the fantasy playoffs from Mar 8)");
  }, 120000);

  test("as_of on a Monday: that week is under way, so the horizon starts the Monday after", () => {
    const t = run(day(14), {}, { ...snapshot, generated_at: `${day(14)}T12:00:00Z` });
    expect(t.weeks_used[0]).toBe("2026-12-14");
    // day(14) is Mon Dec 7: the week of Dec 7 is under way.
    expect(day(14)).toBe("2026-12-07");
  }, 120000);

  test("each-category headline is per week (the average matchup), not summed over the weeks", () => {
    const t = run(day(0));
    const c = t.card!;
    expect(c.headline.category_wins).toBe(Math.round(t.you!.delta_categories! * 100) / 100);
    expect(c.headline.matchups).toBe(t.weeks_used.length);
  }, 120000);

  test("no playoffs given: the regular season runs to the data's end", () => {
    const t = run(day(0), { playoffs: undefined });
    expect(t.weeks_used[0]).toBe("2026-11-30");
    expect(t.weeks_used[t.weeks_used.length - 1]).toBe("2027-04-05");
  }, 120000);
});
