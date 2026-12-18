import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { weeksAfter } from "../src/dropguard";
import { day, EARLY, LATE, mine, other, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/**
 * Issue #83: the rest-of-season horizon ends at the fantasy season's last day (`league.season_end`), not the NBA season's.
 * Fixture schedule: 20 weeks from Mon 2026-11-23 to Sun 2027-04-11.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 140; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const league = { teams: 14, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const };
const run = (lg: object) => (analyzeLeague({
  league: { ...league, ...lg }, roster: mine.map(ref), as_of: day(0),
  trade: { weeks: 300, lineup_slots: 10, give: [ref(starters[9]!)], get: [ref(lateBench[0]!)], other_roster: other.map(ref) },
} as unknown as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;

describe("issue #83: rest of season to the fantasy season's end", () => {
  // Issue #225: the trade horizon starts the week after as_of (Mon Nov 23, so Nov 30) and leaves the fantasy playoffs out.
  test("season_end Mar 28 with playoffs from Mar 8: regular season only, Nov 30 to Mar 7 (14 weeks), on the card", () => {
    const t = run({ season_end: "2027-03-28", playoffs: { first_week: "2027-03-08" } });
    expect(t.horizon).toBe("rest_of_season");
    expect(t.weeks_used.length).toBe(14);
    expect(t.weeks_used[0]).toBe("2026-11-30");
    expect(t.weeks_used[t.weeks_used.length - 1]).toBe("2027-03-01");
    expect(t.horizon_span).toEqual({ start: "2026-11-30", end: "2027-03-07" });
    expect(t.card!.headline.label).toBe("per week, Nov 30 - Mar 7");
    expect(t.assumptions.join(" ")).not.toContain("counted to the NBA season end");
    expect(t.assumptions.join(" ")).not.toContain("WARNING: Only");
  }, 120000);

  test("season_end Mar 28 without playoffs: to the fantasy season's end", () => {
    const t = run({ season_end: "2027-03-28" });
    expect(t.weeks_used.length).toBe(17);
    expect(t.weeks_used[t.weeks_used.length - 1]).toBe("2027-03-22");
  }, 120000);

  test("no season_end: from next week to the NBA season end, and one assumption line", () => {
    const t = run({});
    expect(t.weeks_used.length).toBe(19);
    expect(t.card!.headline.label).toBe("per week, Nov 30 - Apr 11");
    expect(t.assumptions).toContain("Rest of season counted to the NBA season end, Apr 11.");
  }, 120000);

  test("outlook: a listed week after season_end is left out; league.playoffs fills outlook.playoffs", () => {
    const o = analyzeLeague({
      league: { ...league, season_end: day(13), playoffs: { first_week: day(14), teams: 4 } }, roster: mine.map(ref), as_of: day(0), seed: 1,
      outlook: { record: { wins: 30, losses: 30 }, remaining: [day(0), day(7), day(21)].map((week_start) => ({ week_start })), weeks: 100, runs: 200 },
    } as unknown as AnalyzeInput, snapshot).outlook!;
    expect(o.weeks_left).toBe(2);
  }, 120000);

  test("the drop cost's season check stops at season_end too", () => {
    expect(weeksAfter(snapshot, "2026-11-29")).toBe(19);
    expect(weeksAfter(snapshot, "2026-11-29", "2027-03-28")).toBe(17);
  });
});
