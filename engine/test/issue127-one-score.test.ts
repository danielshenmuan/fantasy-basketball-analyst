import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import fx from "./fixtures/players-2025-26.json";
import golden from "./fixtures/golden-2025-26.json";
import {
  CATEGORIES, FALLBACK_WEIGHTS, buildBaseline, categoryZ, draftValues, fantasyValue, gameScore, leagueBaseline, poolWeights,
  rankPlayers, rankingValue, seasonPool, weightsOf, type GameLine, type LeagueBaselines, type PlayerSeason,
} from "../src";

// Issue #127: one formula for the ranking value, the nba_api rankings table and the nightly fantasy score.
const snap = JSON.parse(readFileSync(new URL("../../skills/team-check/data/snapshot.json", import.meta.url), "utf8"));
const players = fx.players as unknown as PlayerSeason[];

describe("measured weights: one implementation (draft help's) for every score", () => {
  // The bundled snapshot's 2025-26 pool (made / attempted shooting).
  const w = poolWeights(seasonPool(snap, "2025-26"), 156);
  test("the strongest category is 1 and every weight is in (0, 1]", () => {
    expect(Math.max(...CATEGORIES.map((c) => w[c]))).toBeCloseTo(1, 12);
    for (const c of CATEGORIES) { expect(w[c]).toBeGreaterThan(0); expect(w[c]).toBeLessThanOrEqual(1); }
  });
  test("luck-heavy categories (STL, FG%, FT%) count least; PTS, REB, AST most", () => {
    for (const c of ["STL", "FG%", "FT%"] as const) expect(w[c]).toBeLessThan(0.7);
    for (const c of ["PTS", "REB", "AST"] as const) expect(w[c]).toBeGreaterThan(0.9);
  });
  test("the fallback set is this pool's weights (3 decimals)", () => {
    for (const c of CATEGORIES) expect(Math.abs(w[c] - FALLBACK_WEIGHTS[c])).toBeLessThan(0.0006);
  });
  test("draft help's nine-category weights come from the same function", () => {
    const d = draftValues({ league: { teams: 12, roster_spots: 13 } } as never, snap);
    for (const c of CATEGORIES) { expect(d.weights![c]).toBeGreaterThan(0); expect(d.weights![c]).toBeLessThanOrEqual(1); }
  });
  test("a bare baseline row (the API's) uses the fallback set", () => {
    expect(weightsOf(golden.baselines as LeagueBaselines)).toEqual({ ...FALLBACK_WEIGHTS });
  });
  test("leagueBaseline carries the pool's weights, blended like the yardstick", () => {
    const lb = leagueBaseline(snap, 156);
    const ref = poolWeights(seasonPool(snap, lb.reference), 156), cur = poolWeights(lb.currentPool, 156), x = lb.weightCurrent;
    expect(x).toBeGreaterThan(0);
    for (const c of CATEGORIES) expect(Math.abs(lb.baseline.weights![c] - ((1 - x) * ref[c] + x * cur[c]))).toBeLessThan(1e-12);
  });
});

describe("fantasyValue default = ranking value", () => {
  const b = leagueBaseline(snap, 156).baseline;
  test("no options: the baseline's weights; equals rankingValue(categoryZ)", () => {
    for (const p of players.slice(0, 40)) {
      const fv = fantasyValue(p.averages, b);
      expect(Math.abs(fv.total - rankingValue(categoryZ(p.averages, b), b.weights!))).toBeLessThan(1e-9);
    }
  });
});

describe("rankings and game scores", () => {
  const out = rankPlayers(snap, {});
  test("weights and baseline come from leagueBaseline (same yardstick as analyze)", () => {
    const lb = leagueBaseline(snap, 156);
    expect(out.baseline).toEqual(lb.baseline);
    expect(out.weights).toEqual(lb.weights);
  });
  test("season window: ranks 1..n in value order, value = rankingValue of z", () => {
    const rows = out.windows.season.players.filter((r) => r.rank !== null);
    rows.forEach((r, i) => expect(r.rank).toBe(i + 1));
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.value).toBeGreaterThanOrEqual(rows[i]!.value);
  });
  test("the average of a player's game scores equals his value on those games' averages", () => {
    const games: GameLine[] = [
      { player_id: 1, game_date: "2026-11-01", pts: 31, reb: 9, ast: 7, stl: 2, blk: 0, fg3m: 4, turnovers: 5, fgm: 11, fga: 22, ftm: 5, fta: 6 },
      { player_id: 1, game_date: "2026-11-03", pts: 12, reb: 4, ast: 3, stl: 0, blk: 1, fg3m: 0, turnovers: 1, fgm: 5, fga: 14, ftm: 2, fta: 4 },
      { player_id: 1, game_date: "2026-11-05", pts: 0, reb: 2, ast: 1, stl: 1, blk: 0, fg3m: 0, turnovers: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 },
    ];
    const mean = (k: keyof GameLine) => games.reduce((s, g) => s + (g[k] as number), 0) / games.length;
    const avg = { pts: mean("pts"), reb: mean("reb"), ast: mean("ast"), stl: mean("stl"), blk: mean("blk"), fg3m: mean("fg3m"),
      turnovers: mean("turnovers"), fgm: mean("fgm"), fga: mean("fga"), ftm: mean("ftm"), fta: mean("fta"), fg_pct: 0, ft_pct: 0 };
    const b = out.baseline;
    const avgScore = games.reduce((s, g) => s + gameScore(g, b), 0) / games.length;
    expect(Math.abs(avgScore - fantasyValue(avg, b).total)).toBeLessThan(1e-9);
  });
  test("game_scores are returned per game, rounded to 3 decimals", () => {
    const g: GameLine = { player_id: 7, game_date: "2026-12-01", pts: 40, reb: 10, ast: 10, stl: 3, blk: 2, fg3m: 5, turnovers: 3, fgm: 15, fga: 25, ftm: 5, fta: 5 };
    const r = rankPlayers(snap, { games: [g] });
    expect(r.game_scores).toEqual([{ player_id: 7, game_date: "2026-12-01", score: Math.round(gameScore(g, r.baseline) * 1000) / 1000 }]);
    expect(r.game_scores[0]!.score).toBeGreaterThan(10);
  });
  test("a short window ranks only players with half the busiest player's games", () => {
    const r = rankPlayers(snap, { windows: { last7: {
      [snap.players[0].id]: { gp: 4, mpg: 30, averages: snap.players[0].seasons.at(-1).averages },
      [snap.players[1].id]: { gp: 1, mpg: 30, averages: snap.players[1].seasons.at(-1).averages },
    } } });
    expect(r.windows.last7.min_games).toBe(2);
    expect(r.windows.last7.players.find((p) => p.player_id === snap.players[1].id)!.rank).toBeNull();
  });
});
