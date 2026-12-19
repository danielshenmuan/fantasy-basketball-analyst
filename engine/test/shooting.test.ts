import { describe, expect, test } from "bun:test";
import { shootingPct } from "../src/shooting";
import { categoryZ } from "../src/fantasyValue";
import { buildBaseline } from "../src/baseline";
import { estimateForm, type RecentWindow, type SnapshotRecent } from "../src/recent";
import { estimateAverages } from "../src/history";
import { analyze, type AnalyzeInput } from "../src/analyze";
import type { Snapshot } from "../src/snapshot";
import type { PlayerSeason, SeasonAverages, SeasonLine } from "../src/types";

// Issue #59: data files up to 2026-12-04 wrote fg_pct / ft_pct as the mean of each game's percentage (games without an attempt
// counted as 0). The engine computes every percentage from made and attempted shots and uses the written one only without them.

/** Vucevic 2026-27 as the file of 2026-12-04 had it: ft_pct 0.206, made / attempted 1.6 / 1.8 = 0.889. */
function line(o: Partial<SeasonAverages> = {}): SeasonAverages {
  return { pts: 9, reb: 7, ast: 2, stl: 0.6, blk: 0.5, fg3m: 0.8, turnovers: 1, fga: 9, fgm: 3.8, fg_pct: 0.363, fta: 1.8, ftm: 1.6, ft_pct: 0.206, ...o };
}
const fixed = (a: SeasonAverages): SeasonAverages => ({ ...a, fg_pct: a.fga > 0 ? a.fgm! / a.fga : (null as unknown as number), ft_pct: a.fta > 0 ? a.ftm! / a.fta : (null as unknown as number) });

describe("shootingPct", () => {
  test("made / attempted when the line has made shots, whatever the written percentage", () => {
    expect(shootingPct(line(), "ft")).toBeCloseTo(1.6 / 1.8, 10);
    expect(shootingPct(line(), "fg")).toBeCloseTo(3.8 / 9, 10);
  });
  test("no attempt: null (the percentage does not exist)", () => {
    expect(shootingPct(line({ fta: 0, ftm: 0, ft_pct: 0 }), "ft")).toBeNull();
    expect(shootingPct(line({ fta: 0, ftm: 0, ft_pct: null as unknown as number }), "ft")).toBeNull();
  });
  test("older line without made shots: the written percentage", () => {
    expect(shootingPct(line({ ftm: undefined, ft_pct: 0.75 }), "ft")).toBe(0.75);
    expect(shootingPct(line({ ftm: undefined, fta: 0, ft_pct: 0.75 }), "ft")).toBeNull();
  });
});

describe("player value and league baseline use made / attempted", () => {
  const pool: PlayerSeason[] = Array.from({ length: 30 }, (_, i) => ({
    player_id: i, name: `P${i}`, gp: 60, mpg: 20 + i / 2,
    averages: line({ pts: 8 + i / 2, fga: 6 + i / 5, fgm: (6 + i / 5) * (0.42 + (i % 7) / 100), fg_pct: 0.3 + (i % 5) / 50, fta: 1 + i / 10, ftm: (1 + i / 10) * (0.7 + (i % 6) / 40), ft_pct: 0.2 + (i % 4) / 10 }),
  }));
  test("the baseline is the same on the bad file and on the fixed one", () => {
    const a = buildBaseline(pool, 20), b = buildBaseline(pool.map((p) => ({ ...p, averages: fixed(p.averages) })), 20);
    expect(a).toEqual(b);
    expect(a.means.m_ft_pct).toBeGreaterThan(0.7);   // the written ft_pct would give about 0.35
  });
  test("a player with no free-throw attempt is left out of the league FT% mean, and has no FT% impact", () => {
    const withNone = [...pool.slice(0, 19), { ...pool[19]!, averages: line({ fta: 0, ftm: 0, ft_pct: null as unknown as number }) }];
    const b = buildBaseline(withNone, 20);
    // The pool's FT% is its total made / total attempted (issue #127).
    const kept = pool.slice(0, 19), mean = kept.reduce((t, p) => t + p.averages.ftm!, 0) / kept.reduce((t, p) => t + p.averages.fta, 0);
    expect(b.means.m_ft_pct).toBeCloseTo(mean, 10);
    expect(categoryZ(withNone[19]!.averages, b)["FT%"]).toBe(0);
  });
  test("the Vucevic line: a good FT% shooter, not a poor one", () => {
    const b = buildBaseline(pool, 20);
    expect(categoryZ(line(), b)["FT%"]).toBeGreaterThan(0);
    expect(categoryZ(line(), b)).toEqual(categoryZ(fixed(line()), b));
  });
});

describe("current form blends made and attempted shots, not rates", () => {
  const REF = "2025-26", CUR = "2026-27";
  const RECENT: SnapshotRecent = { season: CUR, through: "2026-12-02", windows: { last7: { days: 7, from: "2026-11-26" }, last15: { days: 15, from: "2026-11-18" } } };
  const L = (season: string, gp: number, mpg: number, a: SeasonAverages): SeasonLine => ({ season, gp, mpg, averages: a });
  const W = (gp: number, mpg: number, a: SeasonAverages): RecentWindow => ({ gp, mpg, averages: a });
  // 1 of 1 at the line in the last week (written ft_pct 0.333: two games without a free throw), 10 of 20 over the season.
  const p = {
    seasons: [L(CUR, 10, 30, line({ fta: 2, ftm: 1, ft_pct: 0.31 })), L(REF, 60, 30, line({ fta: 4, ftm: 3, ft_pct: 0.6 }))],
    recent: { last7: W(3, 30, line({ fta: 1 / 3, ftm: 1 / 3, ft_pct: 0.333 })), last15: W(5, 30, line({ fta: 0.6, ftm: 0.4, ft_pct: 0.2 })) },
  };
  const o = { reference: REF, current: CUR, recent: RECENT };
  test("FT% is the blended made over the blended attempted, for both horizons", () => {
    for (const horizon of ["pickup", "rest_of_season"] as const) {
      const e = estimateForm(p, { ...o, horizon });
      expect(e.averages!.ft_pct).toBeCloseTo(e.averages!.ftm! / e.averages!.fta, 10);
      expect(e.averages!.ft_pct).toBeGreaterThan(0.5);
    }
  });
  test("same estimate on the bad file and on the fixed one", () => {
    const fx = { seasons: p.seasons.map((s) => ({ ...s, averages: fixed(s.averages) })), recent: Object.fromEntries(Object.entries(p.recent).map(([k, w]) => [k, { ...w, averages: fixed(w.averages) }])) };
    expect(estimateForm(fx, { ...o, horizon: "pickup" })).toEqual(estimateForm(p, { ...o, horizon: "pickup" }));
  });
  test("older file without made shots: written percentages weighted by attempts", () => {
    const old = { seasons: [L(CUR, 10, 30, line({ fta: 2, ftm: undefined, ft_pct: 0.5 })), L(REF, 60, 30, line({ fta: 4, ftm: undefined, ft_pct: 0.75 }))] };
    const e = estimateForm(old, { ...o, horizon: "rest_of_season", recent: null });
    // ADR 0008: each source counts at its weight (this season 1, last season 1), and a percentage is weighted by its attempts.
    expect(e.averages!.ft_pct).toBeCloseTo((1 * 2 * 0.5 + 1 * 4 * 0.75) / (1 * 2 + 1 * 4), 10);
  });
  test("three-season estimate: blended made over blended attempted", () => {
    const e = estimateAverages({ player_id: 1, name: "x", seasons: p.seasons }, CUR, {});
    expect(e.averages!.ft_pct).toBeCloseTo(e.averages!.ftm! / e.averages!.fta, 10);
  });
});

describe("a whole team check gives the same answer on the bad file and on the fixed one", () => {
  const players = Array.from({ length: 200 }, (_, i) => {
    const a = line({ pts: 6 + (i % 23), reb: 2 + (i % 11), ast: 1 + (i % 9), fga: 5 + (i % 13), fgm: (5 + (i % 13)) * (0.4 + (i % 9) / 60), fg_pct: 0.25 + (i % 8) / 40, fta: (i % 10) / 2, ftm: ((i % 10) / 2) * (0.6 + (i % 7) / 25), ft_pct: (i % 5) / 6 });
    return { id: i + 1, name: `Player ${i + 1}`, team: "BOS", seasons: [{ season: "2025-26", gp: 60, mpg: 18 + (i % 17), averages: a }] };
  });
  const bad = { version: 1, generated_at: "2026-12-04T06:21:54Z", reference_season: "2025-26", players } as unknown as Snapshot;
  const good = { ...bad, players: players.map((p) => ({ ...p, seasons: p.seasons.map((s) => ({ ...s, averages: fixed(s.averages) })) })) } as unknown as Snapshot;
  const input: AnalyzeInput = { league: { teams: 10, roster_spots: 13 }, roster: players.slice(40, 53).map((p) => ({ name: p.name })), leagues: 50, seed: 3 };
  test("identical output", () => {
    expect(JSON.stringify(analyze(input, good))).toBe(JSON.stringify(analyze(input, bad)));
  });
});
