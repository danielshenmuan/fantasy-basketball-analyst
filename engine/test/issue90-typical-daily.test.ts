import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";

/**
 * Issue #90: with no opponent roster, the matchup (and so the outlook, which is built from it) put a team about 2 categories a
 * week higher than the waiver and trade tools in a daily-lock league. Since #87 the matchup fields your side day by day (a bench
 * player starts on a day a starter is idle), but its typical opponents were still weekly totals; the waiver and trade weeks have
 * fielded the typical opponents day by day since #40. Now every tool fields them the same way, so the same roster and week give
 * the same number everywhere (within simulation noise).
 *
 * Teams play on lopsided day patterns, so a 13-player roster has bench games to gain on idle days.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const MON = "2026-12-07";
const day = (n: number) => addDays(MON, n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 35; i++) {
  const k = i % 7;
  days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${MON}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const POS = ["PG,SG", "SG,SF", "SF,PF", "PF,C", "C", "PG", "SF", "PF", "SG", "PG,SF", "PF,C", "SG,SF", "C"];
const roster = rank.slice(30, 43).map((i, k) => ({ name: nm(i), positions: POS[k]! }));
const candidates = [{ name: nm(rank[120]!) }];
const ELEVEN = ["FG%", "FT%", "3PM", "Points", "Rebounds", "Assists", "Steals", "Blocks", "Turnovers", "Assist/Turnover Ratio", "Double-Doubles"];
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "UTIL", "UTIL"];
const EACH = { teams: 12, roster_spots: 13, format: "h2h_each_category" as const, slots: SLOTS };
const W = 3000;
type Lg = Record<string, unknown>;

const matchupOf = (league: Lg, week: string, daily = false) =>
  analyze({ league, roster, as_of: MON, matchup: { week_start: week, weeks: W, ...(daily ? { daily: {} } : {}) } }, snapshot).matchup!;
const waiverOf = (league: Lg, horizon = 1) =>
  analyze({ league, roster, as_of: MON, waiver: { weeks: W, horizon_weeks: horizon, candidates, top: 1 } }, snapshot).waiver!;

describe("issue #90: one typical opponent for matchup, outlook, waiver and trade", () => {
  for (const [label, lg] of [["custom categories", { ...EACH, categories: ELEVEN }], ["nine categories", EACH]] as const) {
    const daily = { ...lg, lineup_lock: "daily" as const };
    test(`${label}, daily lock: matchup typical week = waiver one-week baseline (within 0.1 categories)`, () => {
      const m = matchupOf(daily, MON);
      const w = waiverOf(daily);
      expect(w.weeks_used).toEqual([MON]);
      expect(Math.abs(m.each_category!.expected_categories_won - w.baseline_expected_categories!)).toBeLessThan(0.1);
      expect(Math.abs(m.week_win_pct - w.baseline_week_win_pct)).toBeLessThanOrEqual(3);
      expect(m.assumptions.join(" ")).toContain("each day among those with a game");
      // The daily section reads the same typical opponents.
      const d = matchupOf(daily, MON, true);
      expect(d.each_category!.expected_categories_won).toBe(m.each_category!.expected_categories_won);
    }, 60000);
    test(`${label}, daily lock: four weeks of matchups average to the waiver's four-week baseline`, () => {
      const weeks = [0, 7, 14, 21].map((n) => addDays(MON, n));
      const avg = weeks.reduce((s, wk) => s + matchupOf(daily, wk).each_category!.expected_categories_won, 0) / weeks.length;
      expect(Math.abs(avg - waiverOf(daily, 4).baseline_expected_categories!)).toBeLessThan(0.1);
    }, 60000);
    test(`${label}, weekly lock: unchanged, typical opponents are weekly totals on both sides`, () => {
      const m = matchupOf({ ...lg, lineup_lock: "weekly" }, MON);
      expect(m.assumptions.join(" ")).not.toContain("each day among those with a game");
      expect(Math.abs(m.each_category!.expected_categories_won - waiverOf({ ...lg, lineup_lock: "weekly" }).baseline_expected_categories!)).toBeLessThan(0.1);
    }, 60000);
  }

  test("outlook: a typical week is the matchup's number", () => {
    const league = { ...EACH, categories: ELEVEN, lineup_lock: "daily" as const };
    const wk = addDays(MON, 7);
    const o = analyze({
      league, roster, as_of: MON,
      outlook: { record: { wins: 38, losses: 26, ties: 2 }, remaining: [{ week_start: wk }], playoffs: { teams: 6, first_week: addDays(MON, 14) }, weeks: W, runs: 500 },
    }, snapshot).outlook!;
    const m = analyze({ league, roster, as_of: MON, leagues: 30, basis_horizon: "rest_of_season", il_returns: true, matchup: { week_start: wk, weeks: W } }, snapshot).matchup!;
    expect(o.per_week[0]!.expected_categories).toBe(m.each_category!.expected_categories_won);
    expect(m.assumptions.join(" ")).toContain("each day among those with a game");
  }, 60000);
});
