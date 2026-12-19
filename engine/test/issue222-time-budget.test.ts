import { describe, expect, test } from "bun:test";
import { analyze, buildWaiverCard } from "../src";
import { PARTIAL_GROUP } from "../src/analyze";
import { snapshot, mine, other, free, ref, day, EARLY, LATE } from "./daily-moves.fixture";
import { RUN_BUDGET_MS, MIN_CALC_MS } from "../src/yahoo/waiver-run";

/**
 * Issue #222: a live waiver run once took past a minute and the chat app stopped waiting. With `time_budget_ms`, past the budget
 * the optional parts (this matchup's number per move, then the best group of adds) are skipped and listed in `partial`; the
 * ranked moves are measured in full either way.
 */
const league = { teams: 12, roster_spots: 13, format: "h2h_each_category", lineup_lock: "daily" };
const banked = { pts: 300, reb: 120, ast: 70, stl: 18, blk: 12, fg3m: 35, tov: 40, fgm: 110, fga: 230, ftm: 45, fta: 58 };
const games_left = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 2]));
const run = (waiver: object) =>
  analyze({ league, roster: mine.map(ref), as_of: day(3),
    waiver: { candidates: free.map(ref), horizon_weeks: 1, weeks: 300, lineup_slots: 10, top: 4, adds_left: 2, ...waiver },
    matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), so_far: { you: banked, opponent: banked, games_left }, daily: {} } } as never, snapshot);

describe("issue #222: the waiver's time budget", () => {
  test("no budget: every move gets this matchup's number and the group is worked out; nothing is partial", () => {
    const w = run({}).waiver!;
    expect(w.partial).toBeUndefined();
    expect(w.best_use_of_adds).toBeDefined();
    expect(w.this_matchup_baseline).toBeDefined();
    expect(w.moves.every((m) => m.this_matchup)).toBe(true);
  }, 120000);
  test("a budget already spent: same moves and numbers, the optional parts skipped and listed", () => {
    const full = run({}).waiver!, cut = run({ time_budget_ms: 0 }).waiver!;
    // Live moves are ranked by this matchup (issue #216); without it they keep the measured order, so compare as sets.
    const key = (ms: typeof full.moves) => ms.map((m) => `${m.add}|${m.drop}|${m.delta_categories}`).sort();
    expect(key(cut.moves)).toEqual(key(full.moves));
    expect(cut.best_use_of_adds).toBeUndefined();
    expect(cut.partial).toContain(PARTIAL_GROUP);
    expect(cut.moves.some((m) => m.this_matchup)).toBe(false);
    expect(cut.partial!.some((l) => l.startsWith("Time limit: this matchup's number was not worked out for"))).toBe(true);
    const card = buildWaiverCard(cut, { periodWeeks: [1], categoryOrder: ["PTS"], each: true } as never);
    for (const l of cut.partial!) expect(card.notes).toContain(l);
  }, 120000);
  test("the Yahoo run's budget leaves the calculator at least a few seconds", () => {
    expect(RUN_BUDGET_MS).toBeLessThanOrEqual(50_000);
    expect(MIN_CALC_MS).toBeGreaterThan(0);
  });
});
