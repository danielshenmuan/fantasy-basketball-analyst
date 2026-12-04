import { describe, expect, test } from "bun:test";
import { analyze } from "../src";
import { FRESH_PERIOD, NO_ADDS_LEFT, renderWaiverCard } from "../src/card-waiver";
import { snapshot, mine, other, free, ref, day, EARLY, LATE } from "./daily-moves.fixture";

/** Issue #68: the waiver card with no adds left, and with a live score it does not start from. */
const league = { teams: 12, roster_spots: 13, format: "h2h_each_category", lineup_lock: "daily" };
const waiver = { candidates: free.map(ref), horizon_weeks: 1, weeks: 300, lineup_slots: 10 };
const banked = { pts: 300, reb: 120, ast: 70, stl: 18, blk: 12, fg3m: 35, tov: 40, fgm: 110, fga: 230, ftm: 45, fta: 58 };
const games_left = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 2]));

describe("issue #68: no adds left", () => {
  test("the card says No adds left and lists no move (before: 8 moves listed)", () => {
    const w = analyze({ league, roster: mine.map(ref), as_of: day(0), waiver: { ...waiver, adds_left: 0 } } as never, snapshot).waiver!;
    expect(w.moves.length).toBeGreaterThan(0);
    expect(w.card!.rows).toEqual([]);
    expect(w.card!.none).toBe(NO_ADDS_LEFT);
    expect(w.card!.more).toBe(0);
    expect(renderWaiverCard(w.card!)).toContain(NO_ADDS_LEFT);
  }, 60000);
  test("with adds left, the moves are listed as before", () => {
    const w = analyze({ league, roster: mine.map(ref), as_of: day(0), waiver: { ...waiver, adds_left: 2 } } as never, snapshot).waiver!;
    expect(w.card!.rows.length).toBeGreaterThan(0);
    expect(w.card!.none).toBeUndefined();
  }, 60000);
});

describe("issue #68: a live score the waiver numbers do not start from", () => {
  test("the card says fresh period and shows no live gaps (In play now)", () => {
    const o = analyze({ league, roster: mine.map(ref), as_of: day(3), waiver,
      matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), so_far: { you: banked, opponent: banked, games_left } } } as never, snapshot);
    const c = o.waiver!.card!;
    expect(c.notes[0]).toBe(FRESH_PERIOD);
    expect(c.live_gaps).toBeUndefined();
    expect(renderWaiverCard(c)).not.toContain("In play now");
  }, 60000);
  test("no live score: no such note", () => {
    const o = analyze({ league, roster: mine.map(ref), as_of: day(0), waiver } as never, snapshot);
    expect(o.waiver!.card!.notes).not.toContain(FRESH_PERIOD);
  }, 60000);
});
