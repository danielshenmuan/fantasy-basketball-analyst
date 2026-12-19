import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import { NEAR_MISS_POINTS, type TradeOutput } from "../src/analyze";
import { fixture, teamOf, day, EARLY, LATE, mine, ref, snapshot as base } from "./daily-moves.fixture";

/**
 * A partner whose one-for-one swaps all leave one side worse off can still have a fair two-for-one or two-for-two. With no
 * `max_players` given, the search tries swaps of up to 2 players a side before it says no trade helps both sides.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const run = (trade: AnalyzeInput["trade"]) =>
  (analyzeLeague({ league: { teams: 14, roster_spots: 13 }, as_of: "2026-11-25", roster: mine.map(ref), trade } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
// A partner of the best early-schedule players: every one-for-one that helps you costs them.
const partner = fixture.map((_, i) => i).filter((i) => EARLY.includes(teamOf(i))).slice(0, 13).map(ref);
const search = { weeks: 400, lineup_slots: 10, search: true, other_roster: partner };
const WIDE = "No one-for-one swap helps both sides, so swaps of up to 2 players a side were tried too. ";

describe("trade search widens when no one-for-one helps both sides", () => {
  const narrow = run({ ...search, max_players: 1 });
  const wide = run(search);
  test("asked for one-for-one only: no offers, the usual wording, no widening", () => {
    expect(narrow.offers).toEqual([]);
    expect(narrow.explain).not.toContain(WIDE);
    expect(narrow.explain).toEndWith("So no one-for-one swap with this team helps both sides right now.");
  }, 60_000);
  test("no size given: the search tries 2-player swaps, says so, and finds a fair one", () => {
    expect(wide.explain).toStartWith(WIDE);
    expect(wide.offers!.length).toBeGreaterThan(0);
    for (const o of wide.offers!) {
      expect(o.you.delta_points).toBeGreaterThan(0);
      // An offer may cost the other team a little, less than it gains you (the same rule as one-for-one offers).
      expect(o.other_team.delta_points).toBeGreaterThanOrEqual(-NEAR_MISS_POINTS);
      expect(o.you.delta_points).toBeGreaterThan(-o.other_team.delta_points);
    }
    expect(wide.offers!.some((o) => o.give.includes(" + ") || o.get.includes(" + "))).toBe(true);
  }, 60_000);
  test("a partner with one-for-one offers is not widened", () => {
    const late = fixture.map((_, i) => i).filter((i) => LATE.includes(teamOf(i))).slice(0, 13).map(ref);
    const o = run({ ...search, other_roster: late });
    expect(o.offers!.length).toBeGreaterThan(0);
    expect(o.explain).not.toContain(WIDE);
  }, 60_000);
});
