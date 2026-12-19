import { describe, expect, test } from "bun:test";
import { estimateForm, splitsFor, PAST_SEASON, FADE_FULL_GAMES, ROLE_CHANGE_MPG, type RecentWindow, type SnapshotRecent } from "../src/recent";
import type { SeasonAverages, SeasonLine } from "../src/types";

// Issue #45: players are valued on current form. Two pinned cases: a veteran whose role shrank (the Vucevic case of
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

describe("current form (issue #45)", () => {
  test("role shrank: valued well below the three-season level, flagged against last season", () => {
    const e = estimateForm(shrank, opts("pickup"));
    expect(e.averages!.min!).toBeLessThan(22);
    expect(e.averages!.pts).toBeLessThan(11);           // three-season estimate: ~16.5
    expect(e.basis!.basis).toBe("last7+last15+season+2025-26");
    expect(e.basis!.games).toEqual({ season: 17, last7: 3, last15: 5, last30: 10, last_season: 64 });
    expect(e.basis!.role_change).toEqual({ from_mpg: 28.4, to_mpg: 12.9, window: "season", vs: "last_season" });
  });
  test("role grew: minutes and production follow the new role, flagged against the season", () => {
    const e = estimateForm(grew, opts("pickup"));
    expect(e.averages!.min!).toBeGreaterThan(25);
    expect(e.averages!.pts).toBeGreaterThan(8);
    expect(e.basis!.basis).toBe("last7+last15+season");   // 40 games this season: last season no longer used
    expect(e.basis!.games.last_season).toBeUndefined();
    expect(e.basis!.role_change).toEqual({ from_mpg: 14, to_mpg: 32, window: "last7", vs: "season" });
    expect(e.confidence).toBe("high");
  });
  test("trades lean less on the last days than pickups", () => {
    const p = estimateForm(grew, opts("pickup")).averages!.min!, t = estimateForm(grew, opts("rest_of_season")).averages!.min!;
    expect(t).toBeLessThan(p);
    expect(t).toBeGreaterThan(14);
    expect(estimateForm(grew, opts("rest_of_season")).basis!.basis).toBe("last7+last15+last30+season");
  });
  test("one game in a window barely moves the estimate (shrinkage by games)", () => {
    const steady = { seasons: [line(CUR, 40, 30, avg(15, 6, 3, 30))], recent: { last7: win(1, 40, avg(30, 10, 5, 40)), last15: win(1, 40, avg(30, 10, 5, 40)), last30: win(1, 40, avg(30, 10, 5, 40)) } };
    const e = estimateForm(steady, opts("pickup"));
    expect(e.averages!.min!).toBeLessThan(34);
    expect(e.basis!.role_change).toBeUndefined();           // 1 game: below the window's minimum games
  });
  test("no game this season: last season alone, low confidence", () => {
    const e = estimateForm({ seasons: [line(REF, 50, 25, avg(12, 5, 2, 25)), line("2024-25", 70, 32, avg(20, 7, 4, 32))] }, opts("pickup"));
    expect(e.averages!.min!).toBeCloseTo(25, 5);
    expect(e.basis!.basis).toBe("2025-26");
    expect(e.confidence).toBe("low");
  });
  test("last season fades out on the fixed schedule (issue #211), and is dropped from untilGames", () => {
    const at = (gp: number) => estimateForm({ seasons: [line(CUR, gp, 20, avg(10, 4, 2, 20)), line(REF, 70, 34, avg(25, 8, 6, 34))] }, opts("pickup", null));
    expect(at(FADE_FULL_GAMES.volume - 1).averages!.min!).toBeGreaterThan(20);
    expect(at(FADE_FULL_GAMES.volume).averages!.min!).toBeCloseTo(20, 5);
    expect(at(FADE_FULL_GAMES.volume).averages!.pts).toBeCloseTo(10, 5);
    expect(at(PAST_SEASON.untilGames).averages!.min!).toBeCloseTo(20, 5);
  });
  test("older snapshot without splits: season to date, and the basis says so", () => {
    const e = estimateForm(shrank, opts("pickup", null));
    expect(e.basis!.basis).toBe("season+2025-26");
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
    expect(e.averages!.min!).toBeCloseTo(14, 5);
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
    expect(out.assumptions.some((a) => a.includes("no last-7/15/30-day splits"))).toBe(true);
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
