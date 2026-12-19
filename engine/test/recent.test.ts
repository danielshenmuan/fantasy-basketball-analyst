import { describe, expect, test } from "bun:test";
import { estimateForm, splitsFor, PAST_SEASON, VALUE_WEIGHTS, VALUE_MIN_GAMES, ROLE_CHANGE_MPG, type RecentWindow, type SnapshotRecent } from "../src/recent";
import type { SeasonAverages, SeasonLine } from "../src/types";

// Issue #45: players are valued on current form; since ANA-223/224 (ADR 0008) as one weighted average of per-game stats. Two pinned cases: a veteran whose role shrank (the Vucevic case of
// 2026-12-03, his real lines) and a bench player whose role grew.
const REF = "2025-26", CUR = "2026-27";
const RECENT: SnapshotRecent = {
  season: CUR, through: "2026-12-02",
  windows: { last7: { days: 7, from: "2026-11-26" }, last15: { days: 15, from: "2026-11-18" }, last30: { days: 30, from: "2026-11-03" } },
};
/** Per-game line with the made/attempted counts, scaled so per-minute production is `perMin` x a 30-minute line. */
function avg(pts: number, reb: number, ast: number, mpg: number): SeasonAverages {
  const fga = pts / 2.2, fta = pts / 8;
  return { pts, reb, ast, stl: mpg / 40, blk: mpg / 50, fg3m: pts / 12, fg_pct: 0.5, ft_pct: 0.8, turnovers: mpg / 20, fga, fta, fgm: fga * 0.5, ftm: fta * 0.8 };
}
const line = (season: string, gp: number, mpg: number, a: SeasonAverages): SeasonLine => ({ season, gp, mpg, averages: a });
const win = (gp: number, mpg: number, a: SeasonAverages): RecentWindow => ({ gp, mpg, averages: a });

const shrank = {
  seasons: [line(CUR, 17, 12.9, avg(4.5, 3.5, 1.2, 12.9)), line(REF, 64, 28.4, avg(15.1, 8.4, 3.3, 28.4)), line("2024-25", 68, 30.7, avg(18.2, 10, 3.4, 30.7))],
  recent: { last7: win(3, 20, avg(8, 5, 1, 20)), last15: win(5, 20, avg(8.8, 5.2, 1.4, 20)), last30: win(10, 15.3, avg(5.4, 3.8, 1.3, 15.3)) },
};
const grew = {
  seasons: [line(CUR, 40, 14, avg(5, 3, 1, 14)), line(REF, 60, 12, avg(4.5, 2.5, 1, 12))],
  recent: { last7: win(4, 32, avg(15, 7, 3, 32)), last15: win(7, 30, avg(14, 6.5, 2.8, 30)), last30: win(14, 24, avg(10, 5, 2, 24)) },
};
const opts = (horizon: "pickup" | "rest_of_season", recent: SnapshotRecent | null = RECENT) => ({ reference: REF, current: CUR, horizon, recent });

describe("player value: weighted per-game average (ANA-223 / ANA-224, ADR 0008)", () => {
  const W = { last7: 0.5, last14: 1, last30: 1, season: 1, last_season: 1, two_seasons_ago: 0.5 };
  test("the weights are the owner's, and a source needs 3 games", () => {
    expect(VALUE_WEIGHTS).toEqual(W);
    expect(VALUE_MIN_GAMES).toBe(3);
  });
  test("role shrank: every source at its weight (no 14-day window in this file, so the 15-day one stands in)", () => {
    const e = estimateForm(shrank, opts("pickup"));
    const want = (0.5 * 8 + 1 * 8.8 + 1 * 5.4 + 1 * 4.5 + 1 * 15.1 + 0.5 * 18.2) / 5;
    expect(e.averages!.pts).toBeCloseTo(want, 9);
    expect(e.averages!.pts).toBeLessThan(11);           // three-season estimate: ~16.5
    expect(e.basis!.basis).toBe("last7+last15+last30+season+2025-26+2024-25");
    expect(e.basis!.games).toEqual({ season: 17, last7: 3, last15: 5, last30: 10, last_season: 64, two_seasons_ago: 68 });
    expect(e.basis!.role_change).toEqual({ from_mpg: 28.4, to_mpg: 12.9, window: "season", vs: "last_season" });
  });
  test("role grew: the windows pull the value up, flagged against the season", () => {
    const e = estimateForm(grew, opts("pickup"));
    expect(e.averages!.pts).toBeCloseTo((0.5 * 15 + 14 + 10 + 5 + 4.5) / 4.5, 9);
    expect(e.averages!.min!).toBeCloseTo((0.5 * 32 + 30 + 24 + 14 + 12) / 4.5, 9);
    expect(e.basis!.role_change).toEqual({ from_mpg: 14, to_mpg: 32, window: "last7", vs: "season" });
    expect(e.confidence).toBe("high");
  });
  test("the same value for pickups and trades", () => {
    for (const p of [shrank, grew]) expect(estimateForm(p, opts("rest_of_season")).averages).toEqual(estimateForm(p, opts("pickup")).averages!);
  });
  test("a file with a 14-day window uses it, not the 15-day one", () => {
    const rec: SnapshotRecent = { ...RECENT, windows: { ...RECENT.windows!, last14: { days: 14, from: "2026-11-19" } } };
    const p = { ...grew, recent: { ...grew.recent, last14: win(6, 30, avg(20, 6.5, 2.8, 30)) } };
    const e = estimateForm(p, opts("pickup", rec));
    expect(e.averages!.pts).toBeCloseTo((0.5 * 15 + 20 + 10 + 5 + 4.5) / 4.5, 9);
    expect(e.basis!.basis).toBe("last7+last14+last30+season+2025-26");
  });
  test("a source under 3 games is left out and the rest rescale", () => {
    const steady = { seasons: [line(CUR, 40, 30, avg(15, 6, 3, 30))], recent: { last7: win(1, 40, avg(30, 10, 5, 40)), last15: win(2, 40, avg(30, 10, 5, 40)), last30: win(3, 40, avg(30, 10, 5, 40)) } };
    const e = estimateForm(steady, opts("pickup"));
    expect(e.averages!.pts).toBeCloseTo((15 + 30) / 2, 9);
    expect(e.basis!.basis).toBe("last30+season");
    expect(e.basis!.role_change).toBeUndefined();
  });
  test("FG% and FT% are the weighted made over the weighted attempted", () => {
    const e = estimateForm(shrank, opts("pickup"));
    expect(e.averages!.fg_pct).toBeCloseTo(e.averages!.fgm! / e.averages!.fga, 10);
    expect(e.averages!.ft_pct).toBeCloseTo(e.averages!.ftm! / e.averages!.fta, 10);
  });
  test("no game this season: last season and two seasons ago, low confidence", () => {
    const e = estimateForm({ seasons: [line(REF, 50, 25, avg(12, 5, 2, 25)), line("2024-25", 70, 32, avg(20, 7, 4, 32))] }, opts("pickup"));
    expect(e.averages!.pts).toBeCloseTo((12 + 0.5 * 20) / 1.5, 9);
    expect(e.basis!.basis).toBe("2025-26+2024-25");
    expect(e.confidence).toBe("low");
  });
  test("last season keeps its weight however many games this season has (no fade)", () => {
    const at = (gp: number) => estimateForm({ seasons: [line(CUR, gp, 20, avg(10, 4, 2, 20)), line(REF, 70, 34, avg(25, 8, 6, 34))] }, opts("pickup", null));
    for (const gp of [5, 15, PAST_SEASON.untilGames, 60]) expect(at(gp).averages!.pts).toBeCloseTo((10 + 25) / 2, 9);
  });
  test("older snapshot without splits: season to date, and the basis says so", () => {
    const e = estimateForm(shrank, opts("pickup", null));
    expect(e.basis!.basis).toBe("season+2025-26+2024-25");
    expect(e.basis!.games.last7).toBeUndefined();
    expect(e.basis!.role_change?.window).toBe("season");
    expect(splitsFor(undefined, CUR)).toBeNull();
    expect(splitsFor({ ...RECENT, season: "2025-26" }, CUR)).toBeNull();   // splits for another season are not used
    expect(splitsFor({ ...RECENT, windows: null } as unknown as SnapshotRecent, CUR)).toBeNull();
  });
  test("a malformed window is ignored", () => {
    const bad = { seasons: grew.seasons, recent: { last7: win(4, 95, avg(15, 7, 3, 32)) } };
    const e = estimateForm(bad, opts("pickup"));
    expect(e.basis!.games.last7).toBe(0);
    expect(e.averages!.min!).toBeCloseTo((14 + 12) / 2, 5);
  });
  test("threshold is the measured one", () => { expect(ROLE_CHANGE_MPG).toBe(10); });
});

// Through analyze(): the basis reaches the output, old files say they have no splits, files with splits use them.
import fx from "./fixtures/players-2025-26.json";
import { analyze, type PlayerSeason, type Snapshot } from "../src";
describe("current form in analyze()", () => {
  const fixture = fx.players as unknown as PlayerSeason[];
  const harden = fixture.find((p) => p.name === "James Harden")!;
  const base: Snapshot = {
    version: 1, generated_at: "2026-12-03T06:00:00Z", reference_season: REF,
    players: fixture.map((p) => ({ id: p.player_id, name: p.name, seasons: [line(CUR, 17, p.mpg, p.averages), line(REF, p.gp, p.mpg, p.averages)] })),
  };
  const league = { teams: 10, roster_spots: 13 };
  const roster = [{ name: "James Harden" }];
  test("an old file: season to date, and the assumptions say there are no splits", () => {
    const out = analyze({ league, roster }, base);
    expect(out.assumptions.some((a) => a.includes("no last-7/14/30-day splits"))).toBe(true);
    expect(out.players[0]!.basis!.basis).toBe(`season+${REF}`);
  });
  test("a file with splits: the role shrank, the team check says so", () => {
    const small = { ...harden.averages, pts: 6, ast: 2, fga: 5, fta: 1, fgm: 2.2, ftm: 0.8 };
    const snap: Snapshot = {
      ...base, recent: RECENT,
      players: base.players.map((p) => (p.name === "James Harden" ? { ...p, recent: { last7: win(3, 14, small), last15: win(6, 14, small) } } : p)),
    };
    const out = analyze({ league, roster }, snap), before = analyze({ league, roster }, base);
    const p = out.players[0]!;
    expect(p.basis!.basis).toBe(`last7+last15+season+${REF}`);
    expect(p.basis!.role_change).toMatchObject({ window: "last7", to_mpg: 14 });
    expect(p.note).toContain("Role shrank");
    expect(out.categories.PTS.total).toBeLessThan(before.categories.PTS.total);
  });
});
