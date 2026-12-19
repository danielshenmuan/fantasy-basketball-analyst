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
  test("the card says fresh period and shows no live gaps (the Close line)", () => {
    const o = analyze({ league, roster: mine.map(ref), as_of: day(3), waiver,
      matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), so_far: { you: banked, opponent: banked, games_left } } } as never, snapshot);
    const c = o.waiver!.card!;
    expect(c.notes[0]).toBe(FRESH_PERIOD);
    expect(c.live_gaps).toBeUndefined();
    expect(renderWaiverCard(c)).not.toContain("Close:");
  }, 60000);
  test("no live score: no such note", () => {
    const o = analyze({ league, roster: mine.map(ref), as_of: day(0), waiver } as never, snapshot);
    expect(o.waiver!.card!.notes).not.toContain(FRESH_PERIOD);
  }, 60000);
});

describe("issue #68: live waiver, two numbers per move", () => {
  // Thursday of the week (day 3): Mon-Wed already played and banked.
  const req = (extra: object = {}) => ({
    league, roster: mine.map(ref), as_of: day(3), team_name: "Downtown Splash",
    waiver: { ...waiver, horizon_weeks: 1, top: 4, ...extra },
    matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), so_far: { you: banked, opponent: banked, games_left }, daily: {} },
  });
  const o = analyze(req() as never, snapshot);
  const w = o.waiver!;
  test("the same baseline in waiver and matchup", () => {
    expect(w.this_matchup_baseline!.expected_categories).toBe(o.matchup!.daily!.each_category!.expected_categories_won);
    expect(w.this_matchup_baseline!.week_win_pct).toBe(o.matchup!.daily!.baseline_week_win_pct);
  }, 120000);
  test("this matchup counts only games from as_of, and equals the streaming number for the same move", () => {
    expect(w.moves.length).toBeGreaterThan(0);
    for (const m of w.moves) {
      const t = m.this_matchup!;
      expect(t.days_played.every((d) => d >= day(3))).toBe(true);
      expect(t.games).toBe(t.days_played.length);
      const s = analyze({ ...req(), waiver: undefined, matchup: { ...req().matchup, daily: { stream: { candidates: [{ name: m.add }], droppable: m.drop ? [m.drop] : [], ...(m.drop ? {} : { open_spot: true }) } } } } as never, snapshot)
        .matchup!.daily!.streaming!.moves.find((x) => x.add === m.add && x.drop === m.drop)!;
      expect(t.delta_categories).toBe(s.delta_categories!);
      expect(t.delta_points).toBe(s.delta_points);
      expect(t.games).toBe(s.days_played.length);
    }
  }, 300000);
  test("the move's own number covers the weeks after this matchup", () => {
    expect(w.weeks_used[0]! > day(6)).toBe(true);
    // Issues #216-#218: the card leads with this week; the weeks after are one labelled line per row.
    expect(w.card!.header.horizon).toBe("this week");
    expect(w.card!.later_label).toBe("next week");
    expect(w.card!.notes).not.toContain(FRESH_PERIOD);
    const html = renderWaiverCard(w.card!);
    expect(html).toContain("This week: <b>");
    expect(html).toContain("Change in expected categories won this week");
    expect(html).toContain("Next week: <b");
  }, 120000);
  test("issue #216: by default (live) the moves are ranked by this matchup; rank_by horizon keeps the weeks after", () => {
    const d = w.moves.map((m) => m.this_matchup!.delta_categories!);
    expect(d).toEqual([...d].sort((a, b) => b - a));
    const h = analyze(req({ rank_by: "horizon" }) as never, snapshot).waiver!;
    expect(h.card!.header.horizon).toBe("this week");
    expect(new Set(h.moves.map((m) => m.add))).toEqual(new Set(w.moves.map((m) => m.add)));
  }, 120000);
  test("rank_by this_matchup orders by this matchup's number", () => {
    const r = analyze(req({ rank_by: "this_matchup" }) as never, snapshot).waiver!;
    const d = r.moves.map((m) => m.this_matchup!.delta_categories!);
    expect(d).toEqual([...d].sort((a, b) => b - a));
  }, 120000);
});
