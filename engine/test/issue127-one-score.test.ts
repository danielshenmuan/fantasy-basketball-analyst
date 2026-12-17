import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CATEGORIES, FV_WEIGHTS, categoryZ, contributions, fantasyRankingOf, fantasyValue, fantasyValueOf, gameScore, leagueBaseline,
  buildBaseline, minusOne, rankPlayers, squashZ, totalsOf, type Category, type GameLine,
} from "../src";

// Issue #127 (ADR 0006): Fantasy Value (fixed weights) powers analyses and the per-game score; Fantasy Ranking (FV minus
// the worst category) ranks players on the games in a window only.
const snap = JSON.parse(readFileSync(new URL("../../skills/team-check/data/snapshot.json", import.meta.url), "utf8"));
const zOf = (vals: number[]) => Object.fromEntries(CATEGORIES.map((c, i) => [c, vals[i]!])) as Record<Category, number>;

const squashed = (z: Record<Category, number>) => Object.fromEntries(CATEGORIES.map((c) => [c, squashZ(z[c])])) as Record<Category, number>;

// Issue #189: category z above 1 becomes 1 + ln(z) in Fantasy Ranking only.
describe("squashZ (log above 1)", () => {
  test("z of 1 or lower, negatives included, is unchanged", () => {
    for (const z of [-5, -1, 0, 0.3, 1]) expect(squashZ(z)).toBe(z);
  });
  test("above 1 it is 1 + ln(z): 2 -> 1.693, 4 -> 2.386, 8 -> 3.079, continuous at 1", () => {
    expect(squashZ(2)).toBeCloseTo(1.6931, 4);
    expect(squashZ(4)).toBeCloseTo(2.3863, 4);
    expect(squashZ(8)).toBeCloseTo(3.0794, 4);
    expect(squashZ(1.0000001)).toBeCloseTo(1, 6);
  });
  test("Fantasy Value stays on the raw z; only the Fantasy Ranking squashes", () => {
    const z = zOf([8, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(fantasyValueOf(z)).toBeCloseTo(8 + 1 * 1 + 1 * 1 + 0.9 + 0.9 + 0.7 * 4, 10);
    expect(fantasyRankingOf(z).score).toBeCloseTo(fantasyValueOf(squashed(z)) - 0.7, 10);
  });
  test("a one-stat specialist falls: blocks z 4 + weak free throws ranks below a balanced player", () => {
    const big = zOf([0.3, 3, 0, 0, 4, -1, 1.5, -1.5, 0]);
    const balanced = zOf([1.2, 1, 1, 1, 0.5, 1, 0.5, 0.5, 0.5]);
    expect(fantasyRankingOf(big).score).toBeLessThan(fantasyRankingOf(balanced).score);
  });
});

describe("Fantasy Ranking = Fantasy Value minus the worst weighted category", () => {
  test("drops the lowest weight x z, which can be turnovers", () => {
    const z = zOf([2, 1, 0.5, 0, 1, 1, 0.2, 0.3, -3]); // TO z -3 -> -2.1 weighted, the worst
    const fr = fantasyRankingOf(z);
    expect(fr.dropped).toBe("TO");
    expect(fr.score).toBeCloseTo(fantasyValueOf(squashed(z)) + 0.7 * 3, 12);
  });
  test("weights decide which is worst: STL -1 (x0.7 = -0.7) beats REB -0.8 (x1)", () => {
    const z = zOf([1, -0.8, 1, -1, 1, 1, 1, 1, 1]);
    expect(fantasyRankingOf(z).dropped).toBe("REB");
  });
  test("an all-positive player still drops his smallest category", () => {
    const z = zOf([3, 2, 2, 1, 1, 1, 1, 1, 0.5]);
    const fr = fantasyRankingOf(z);
    expect(fr.score).toBeCloseTo(fantasyValueOf(squashed(z)) - contributions(squashed(z))[fr.dropped], 12);
    expect(fr.score).toBeLessThan(fantasyValueOf(squashed(z)));
  });
  test("minusOne on a plain list", () => {
    expect(minusOne([1, -2, 3])).toBe(4);
    expect(minusOne([])).toBe(0);
  });
});

describe("rankings: windows, lists, minimum games", () => {
  const recent = snap.players.filter((p: { recent?: Record<string, unknown> }) => p.recent?.last7);
  const last7 = Object.fromEntries(recent.map((p: { id: number; recent: Record<string, { gp: number; mpg?: number; min?: number; averages?: unknown }> }) => {
    const r = p.recent.last7 as { gp: number; mpg?: number; averages: { min?: number } };
    return [String(p.id), { gp: r.gp, mpg: r.mpg ?? r.averages.min ?? 30, averages: r.averages }];
  }));
  const out = rankPlayers(snap, { windows: { last7 } });
  test("every window has an average and a total list; season and 7D are filled", () => {
    for (const w of ["last1", "last7", "last14", "last30", "season"] as const) {
      expect(Array.isArray(out.windows[w].average)).toBe(true);
      expect(Array.isArray(out.windows[w].total)).toBe(true);
    }
    expect(out.windows.season.average.length).toBeGreaterThan(200);
    expect(out.windows.last7.average.length).toBeGreaterThan(50);
  });
  test("minimum 5 games for the season list, 1 for the day, 7, 14 and 30 days", () => {
    expect(out.windows.season.min_games).toBe(5);
    for (const w of ["last1", "last7", "last14", "last30"] as const) expect(out.windows[w].min_games).toBe(1);
    for (const r of out.windows.season.average) expect(r.rank === null).toBe(r.gp < 5);
  });
  test("ranked by Fantasy Ranking, dense ranks; the score is FV minus the dropped category", () => {
    for (const list of ["average", "total"] as const) {
      const rows = out.windows.season[list].filter((r) => r.rank !== null);
      rows.forEach((r, i) => expect(r.rank).toBe(i + 1));
      for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.fantasy_ranking).toBeGreaterThanOrEqual(rows[i]!.fantasy_ranking);
      for (const r of rows.slice(0, 30)) {
        const sq = squashed(r.z), k = FV_WEIGHTS[r.dropped] * sq[r.dropped];
        expect(Math.abs(r.fantasy_ranking - (fantasyValueOf(sq) - k))).toBeLessThan(2e-3);
        for (const c of CATEGORIES) expect(FV_WEIGHTS[c] * sq[c]).toBeGreaterThanOrEqual(k - 1e-3);
      }
    }
  });
  test("no last-season blend: a player with no game this season is not listed", () => {
    const season = out.season;
    const none = snap.players.find((p: { seasons: { season: string; gp: number }[] }) => !p.seasons.some((s) => s.season === season && s.gp > 0));
    expect(none).toBeDefined();
    expect(out.windows.season.average.some((r) => r.player_id === none.id)).toBe(false);
  });
  test("totals list: a player with more games moves up against the average list", () => {
    const a = out.windows.season.average, t = out.windows.season.total;
    expect(a.map((r) => r.player_id).slice(0, 25)).not.toEqual(t.map((r) => r.player_id).slice(0, 25));
  });
  test("yardstick = every player at the game minimum, no top-156 cut", () => {
    const season = out.season;
    const pool = snap.players.flatMap((p: { id: number; name: string; seasons: { season: string; gp: number; mpg: number; averages: unknown }[] }) => {
      const l = p.seasons.find((s) => s.season === season);
      return l && l.gp >= 5 ? [{ player_id: p.id, name: p.name, gp: l.gp, mpg: l.mpg, averages: l.averages }] : [];
    });
    expect(pool.length).toBeGreaterThan(156);
    const b = buildBaseline(pool as never, pool.length);
    const top = out.windows.season.average[0]!;
    const line = pool.find((x: { player_id: number }) => x.player_id === top.player_id)! as { averages: never };
    expect(Math.abs(fantasyValueOf(categoryZ(line.averages, b)) - top.fantasy_value)).toBeLessThan(1e-3);
  });
  test("min_games can be set per window and is echoed", () => {
    const o = rankPlayers(snap, { windows: { last7 }, min_games: { last7: 3, season: 10 } });
    expect([o.windows.last7.min_games, o.windows.season.min_games, o.windows.last1.min_games, o.windows.last14.min_games]).toEqual([3, 10, 1, 1]);
    for (const r of o.windows.last7.average) expect(r.rank === null).toBe(r.gp < 3);
  });
  test("totalsOf multiplies counting stats and attempts by games, keeps percentages", () => {
    const x = totalsOf({ gp: 4, mpg: 30, averages: { pts: 20, reb: 5, ast: 3, stl: 1, blk: 1, fg3m: 2, turnovers: 2, fga: 15, fta: 5, fgm: 7, ftm: 4, fg_pct: 0.467, ft_pct: 0.8 } });
    expect([x.pts, x.fga, x.fgm, x.fg_pct, x.ft_pct]).toEqual([80, 60, 28, 0.467, 0.8]);
  });
});

describe("per-game fantasy score = Fantasy Value of the game line", () => {
  const b = leagueBaseline(snap, 156).baseline;
  test("the average of a player's game scores equals the FV of his average line", () => {
    const games: GameLine[] = [
      { player_id: 1, game_date: "2026-11-01", pts: 31, reb: 9, ast: 7, stl: 2, blk: 0, fg3m: 4, turnovers: 5, fgm: 11, fga: 22, ftm: 5, fta: 6 },
      { player_id: 1, game_date: "2026-11-03", pts: 12, reb: 4, ast: 3, stl: 0, blk: 1, fg3m: 0, turnovers: 1, fgm: 5, fga: 14, ftm: 2, fta: 4 },
      { player_id: 1, game_date: "2026-11-05", pts: 0, reb: 2, ast: 1, stl: 1, blk: 0, fg3m: 0, turnovers: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 },
    ];
    const mean = (k: keyof GameLine) => games.reduce((s, g) => s + (g[k] as number), 0) / games.length;
    const avg = { pts: mean("pts"), reb: mean("reb"), ast: mean("ast"), stl: mean("stl"), blk: mean("blk"), fg3m: mean("fg3m"),
      turnovers: mean("turnovers"), fgm: mean("fgm"), fga: mean("fga"), ftm: mean("ftm"), fta: mean("fta"), fg_pct: 0, ft_pct: 0 };
    const avgScore = games.reduce((s, g) => s + gameScore(g, b), 0) / games.length;
    expect(Math.abs(avgScore - fantasyValue(avg, b).total)).toBeLessThan(1e-9);
  });
  test("rankPlayers returns game scores on the analyses' yardstick", () => {
    const g: GameLine = { player_id: 7, game_date: "2026-12-01", pts: 40, reb: 10, ast: 10, stl: 3, blk: 2, fg3m: 5, turnovers: 3, fgm: 15, fga: 25, ftm: 5, fta: 5 };
    const r = rankPlayers(snap, { games: [g] });
    expect(r.baseline).toEqual(b);
    expect(r.game_scores[0]!.score).toBe(Math.round(gameScore(g, b) * 1000) / 1000);
    expect(r.weights).toEqual({ ...FV_WEIGHTS });
  });
  test("fantasyValue's total is fantasyValueOf(categoryZ)", () => {
    const p = snap.players[0].seasons[0];
    expect(Math.abs(fantasyValue(p.averages, b).total - fantasyValueOf(categoryZ(p.averages, b)))).toBeLessThan(1e-12);
  });
});
