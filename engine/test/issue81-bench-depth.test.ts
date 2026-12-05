import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { day, EARLY, LATE, earlyBench, free, lateBench, nm, other, ref, snapshot as base, starters } from "./daily-moves.fixture";

/**
 * Issue #81: in a daily-lock league the trade fields the bench on days the starters do not play, and an open spot as a streaming
 * spot. Two injured players coming back used to make every week 15 active for 13 spots, so the lowest-valued players sat all
 * season and a 2-for-1 equalled the 1-for-1. Now they sit only from the injured players' return day.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const league = { teams: 14, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const, il_slots: 2, il_eligible_statuses: ["OUT"] };
// Two late-team bench players (they play the late days) and one early-team bench player (never in a counted slot).
const bench = [lateBench[3]!, free[0]!, earlyBench[0]!];
const mine = [...starters, ...bench];
const il = (back: string) => [lateBench[4]!, lateBench[5]!].map((i) => ({ name: nm(i), status: "IL" as const, injury: "OUT", return_date: back }));
const run = (roster: object[], give: number[]) => (analyzeLeague({
  league, roster, as_of: day(0),
  trade: { weeks: 1200, lineup_slots: 10, horizon: "weeks", horizon_weeks: 4, other_roster: other.map(ref), give: give.map(ref), get: [ref(lateBench[0]!)] },
} as unknown as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;

describe("issue #81: bench depth and the open spot in daily-league trades", () => {
  test("injured players out a month: 2-for-1s giving different bench players differ, and differ from the 1-for-1", () => {
    const roster = [...mine.map(ref), ...il(day(14))];
    const one = run(roster, [starters[9]!]);
    const a = run(roster, [starters[9]!, bench[0]!]), b = run(roster, [starters[9]!, bench[1]!]);
    expect(a.you!.delta_categories).not.toBe(b.you!.delta_categories);
    expect(a.you!.categories_delta).not.toEqual(one.you!.categories_delta);
    // Once both are back the roster is one over: no open spot is claimed, and the card says who sits.
    expect(a.you!.roster_rule).toBeUndefined();
    expect(a.you!.on_return?.over).toBe(1);
    expect(a.card!.notes.some((n) => n.startsWith(`When ${nm(lateBench[4]!)} and ${nm(lateBench[5]!)} return: 1 over, `))).toBe(true);
    expect(a.card!.notes).not.toContain("Open roster spot: valued as a streaming spot.");
  }, 180000);

  test("back mid-week: the bench plays until the return day, so the 2-for-1s still differ", () => {
    const roster = [...mine.map(ref), ...il(day(3))];
    const a = run(roster, [starters[9]!, bench[0]!]), b = run(roster, [starters[9]!, bench[1]!]);
    expect(a.you!.categories_delta).not.toEqual(b.you!.categories_delta);
  }, 180000);

  test("no injured player returning: the 2-for-1 that opens a spot differs from the 1-for-1", () => {
    const roster = mine.map(ref);
    const one = run(roster, [starters[9]!]);
    // The early-team bench player never plays: what the 2-for-1 adds is the open spot alone.
    const two = run(roster, [starters[9]!, bench[2]!]);
    expect(two.you!.roster_rule).toEqual({ dropped: [], filled: 1 });
    expect(two.you!.delta_categories!).toBeGreaterThan(one.you!.delta_categories!);
    expect(two.you!.on_return).toBeUndefined();
  }, 180000);
});
