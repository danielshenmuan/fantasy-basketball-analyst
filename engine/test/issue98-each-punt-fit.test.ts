import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderWaiverCard } from "../src/card-waiver";

/**
 * Issue #98: in an each-category league a stated punt is a decision to stop valuing those categories. Beside the overall change
 * (every category, which still ranks moves) the trade and waiver give the change over the kept categories only: the sum of the
 * kept categories' parts of the overall change.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) {
  const k = i % 7;
  days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
const candidates = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i)).slice(0, 9).map((i) => ({ name: nm(i) }));
const EACH = { teams: 12, roster_spots: 13, format: "h2h_each_category" as const };
const PUNT = ["REB", "BLK", "FG%"];
const kept = (d: Record<string, number>) => Object.entries(d).filter(([c]) => !PUNT.includes(c)).reduce((t, [, v]) => t + v, 0);

describe("issue #98: each-category punt fit", () => {
  const trade = (punt?: string[]) => analyze({ league: EACH, roster, trade: { weeks: 300, lineup_slots: 10, horizon: "weeks", horizon_weeks: 1, give: [roster[0]!], get: [opponent[0]!], ...(punt ? { punt } : {}) } }, snapshot).trade!;
  test("trade: punt Δ = the sum of the six kept categories' parts (±0.02); the overall Δ does not change", () => {
    const t = trade(PUNT), t0 = trade();
    const y = t.you!;
    expect(y.delta_categories).toBe(t0.you!.delta_categories!);
    expect(y.each_punt_fit).toBeDefined();
    expect(y.each_punt_fit!.punted).toEqual(PUNT);
    expect(y.each_punt_fit!.kept).toBe(6);
    expect(Math.abs(y.each_punt_fit!.delta_categories - kept(y.categories_delta!))).toBeLessThanOrEqual(0.02);
    expect(y.each_punt_fit!.after_expected_categories).toBeLessThanOrEqual(6);
    expect(t0.you!.each_punt_fit).toBeUndefined();
    // The card leads with the kept categories (issue #120) and keeps overall beside it.
    const line = t.card!.notes.find((n) => n.startsWith("With your stated punt"))!;
    expect(line).toContain("With your stated punt (REB, BLK, FG%), the numbers count your 6 kept categories");
    expect(t.card!.headline!.delta_points).toBe(y.each_punt_fit!.delta_categories);
    expect(t.card!.headline!.overall!.delta_points).toBe(y.delta_categories!);
  }, 60000);
  test("waiver: every move and the baseline carry the kept-category numbers; ranking unchanged", () => {
    const w = analyze({ league: EACH, roster, waiver: { weeks: 300, lineup_slots: 10, horizon_weeks: 1, candidates, top: 5, adds_left: 2, punt: PUNT } }, snapshot).waiver!;
    const w0 = analyze({ league: EACH, roster, waiver: { weeks: 300, lineup_slots: 10, horizon_weeks: 1, candidates, top: 5, adds_left: 2 } }, snapshot).waiver!;
    expect(w.moves.map((m) => m.add)).toEqual(w0.moves.map((m) => m.add));
    expect(w.each_punt_fit).toMatchObject({ punted: PUNT, kept: 6 });
    for (const m of w.moves) {
      expect(m.each_punt_fit).toBeDefined();
      expect(Math.abs(m.each_punt_fit!.delta_categories - kept(m.categories_delta!))).toBeLessThanOrEqual(0.02);
    }
    if (w.best_use_of_adds?.moves.length) expect(w.best_use_of_adds.each_punt_fit).toBeDefined();
    expect(renderWaiverCard(w.card!)).toContain("With your stated punt");
  }, 60000);
});

describe("issue #98: team check with a stated punt", () => {
  const run = (punt?: string[]) => analyze({ league: EACH, roster, ...(punt ? { punt } : {}), matchup: { weeks: 300, lineup_slots: 10 } } as never, snapshot) as import("../src").AnalyzeOutput;
  const o = run(PUNT), o0 = run();
  test("kept categories only: ranking, weekly chances, expected categories out of 6", () => {
    const v = o.punt_view!;
    expect(v.punted).toEqual(PUNT);
    expect(v.kept).toEqual(["PTS", "AST", "STL", "3PM", "FT%", "TO"]);
    expect(v.ranking.map((r) => r.category).sort()).toEqual([...v.kept].sort());
    expect(Object.keys(v.week!.categories_win_pct).sort()).toEqual([...v.kept].sort());
    expect(v.week!.of).toBe(6);
    expect(v.week!.expected_categories!).toBeLessThanOrEqual(6);
    expect(v.week!.expected_categories!).toBeLessThan(o.matchup!.each_category!.expected_categories_won);
    expect(o0.punt_view).toBeUndefined();
    // The overall numbers do not change.
    expect(o.ranking).toEqual(o0.ranking);
  }, 60000);
  test("players ranked weakest first on the kept categories, punted categories left out", () => {
    const v = o.punt_view!;
    for (const p of v.players!) {
      const z = o.players.find((x) => x.name === p.name)!.z!;
      expect(p.value).toBeCloseTo(v.kept.reduce((t, c) => t + z[c as keyof typeof z], 0), 1);
    }
    for (let i = 1; i < v.players!.length; i++) expect(v.players![i]!.value).toBeGreaterThanOrEqual(v.players![i - 1]!.value);
  }, 60000);
  test("the card shows the kept rows and names the punt", () => {
    expect(o.team_card!.rows.map((r) => r.name)).toEqual(["PTS", "AST", "STL", "3PM", "FT%", "TO"]);
    expect(o.team_card!.notes.join(" ")).toMatch(/^Punting REB, BLK, FG%: \d\.\d\d of 6 kept categories expected a week; rows show the 6 kept\.$/m);
  }, 60000);
});
