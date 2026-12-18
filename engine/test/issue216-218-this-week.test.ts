import { describe, expect, test } from "bun:test";
import { analyze, buildWaiverCard, renderWaiverCard } from "../src";
import { snapshot, mine, other, free, ref, day, EARLY, LATE } from "./daily-moves.fixture";

/**
 * Issues #216, #217, #218 (Daniel's decisions): the live waiver judges pickups on this week's matchup only (ranked by it, a usually
 * punted category counts when it is winnable this week), its headline is this week's number before → after against the real
 * opponent, and every number has a unit: each category's chance to win, before → after.
 */
const league = { teams: 12, roster_spots: 13, format: "h2h_each_category", lineup_lock: "daily" };
const banked = { pts: 300, reb: 120, ast: 70, stl: 18, blk: 12, fg3m: 35, tov: 40, fgm: 110, fga: 230, ftm: 45, fta: 58 };
const games_left = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 2]));
const req = (extra: object = {}) => ({
  league, roster: mine.map(ref), as_of: day(3),
  waiver: { candidates: free.map(ref), horizon_weeks: 1, weeks: 300, lineup_slots: 10, top: 4, ...extra },
  matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), opponent_name: "Team Rival", so_far: { you: banked, opponent: banked, games_left }, daily: {} },
});

describe("issues #216-#218: the live waiver card is this week's matchup", () => {
  const w = analyze(req() as never, snapshot).waiver!;
  const c = w.card!;
  test("#217: the header and headline are this week vs the real opponent, before → with the top move", () => {
    expect(c.header.horizon).toBe("this week vs Team Rival");
    expect(c.baseline.this_matchup).toBe(w.this_matchup_baseline!.expected_categories!);
    expect(c.baseline.this_matchup_after).toBe(Math.round((c.baseline.this_matchup! + c.rows[0]!.delta_points) * 100) / 100);
    expect(renderWaiverCard(c)).toContain("This week vs Team Rival: <b>");
  }, 120000);
  test("#216: rows are ranked by this week's change, and each row's number is that change", () => {
    const d = c.rows.map((r) => r.delta_points);
    expect(d).toEqual([...d].sort((a, b) => b - a));
    for (let i = 0; i < c.rows.length; i++) expect(c.rows[i]!.delta_points).toBe(w.moves[i]!.this_matchup!.delta_categories!);
  }, 120000);
  test("#218: each category's chance to win before → after, from the same simulation, and units on every number", () => {
    const html = renderWaiverCard(c);
    for (let i = 0; i < c.rows.length; i++) {
      const pct = w.moves[i]!.this_matchup!.categories_pct!;
      for (const x of c.rows[i]!.this_week_categories ?? []) {
        expect([x.before, x.after]).toEqual(pct[x.name]!);
        expect(Math.abs(x.after - x.before)).toBeGreaterThanOrEqual(2);
        expect(html).toContain(`${x.before}% → ${x.after}%`);
      }
    }
    expect(html).toMatch(/[+−]\d\.\d\d categories/);
    expect(html).not.toMatch(/fa-wnum[^>]*>[+−]?\d+\.\d+</);
  }, 120000);
});

describe("#216: a usually punted category winnable this week", () => {
  test("the row says it helps the punted category this week", () => {
    const tm = { games: 2, days_played: [day(4), day(5)], counted_days: [day(4), day(5)], counted_games: 2, full_days: [], week_win_pct: 50, delta_points: 1, expected_categories: 4.5, delta_categories: 0.1, categories_pct: { "FT%": [40, 52], PTS: [50, 51] } };
    const out = { moves: [{ add: "A", drop: "X", delta_points: 1, delta_categories: 0.05, this_matchup: tm }], not_ranked: [], baseline_week_win_pct: 50, baseline_expected_categories: 4.4, this_matchup_baseline: { week_win_pct: 50, expected_categories: 4.4 }, each_punt_fit: { punted: ["FT%"], kept: 8, baseline_expected_categories: 4 } };
    const card = buildWaiverCard(out as never, { live: true, each: true, periodWeeks: [1], categoryOrder: ["PTS", "FT%"], eachPunt: ["FT%"] } as never);
    expect(card.rows[0]!.punt_helps).toEqual(["FT%"]);
    expect(card.rows[0]!.this_week_categories).toEqual([{ name: "FT%", before: 40, after: 52 }]);
    expect(renderWaiverCard(card)).toContain("Helps FT% this week (you usually punt it)");
  });
});
