import { describe, expect, test } from "bun:test";
import { estimateForm, fadeWeight, FADE_FULL_GAMES, PCT_SHRINK_ATTEMPTS, PAST_SEASON } from "../src/recent";
import type { SeasonAverages, SeasonLine } from "../src/types";

/**
 * Issue #211 (owner's decision Dec 18, back-tested): early in the season each stat fades from last season's per game to this
 * season's on a fixed schedule, full at 15 games (volume stats, minutes) or 25 (steals, blocks, threes); FG% and FT% shrink
 * toward last season by this season's attempts (250 and 75).
 */
const REF = "2025-26", CUR = "2026-27";
const a = (pts: number, stl: number, fg: number, fga: number, mpg: number): SeasonAverages =>
  ({ pts, reb: 5, ast: 3, stl, blk: 0.5, fg3m: 1, fg_pct: fg, ft_pct: 0.8, turnovers: 2, fga, fta: 4, fgm: fga * fg, ftm: 3.2, min: mpg } as SeasonAverages);
const line = (season: string, gp: number, mpg: number, x: SeasonAverages): SeasonLine => ({ season, gp, mpg, averages: x });
// Same minutes both seasons so the per-minute model gives the per-game lines back exactly.
const at = (g: number) => estimateForm({ seasons: [line(CUR, g, 30, a(20, 1, 0.5, 15)), line(REF, 70, 30, a(10, 2, 0.4, 15))] },
  { reference: REF, current: CUR, horizon: "rest_of_season", recent: null }).averages!;

describe("issue #211: fixed fade from last season", () => {
  test("the weights: full at 15 games for volume, 25 for STL/BLK/3PM", () => {
    expect(FADE_FULL_GAMES).toEqual({ volume: 15, slow: 25 });
    expect(PCT_SHRINK_ATTEMPTS).toEqual({ fg_pct: 250, ft_pct: 75 });
    expect(fadeWeight("pts", 5)).toBeCloseTo(1 / 3, 10);
    expect(fadeWeight("stl", 5)).toBeCloseTo(0.2, 10);
    expect(fadeWeight("pts", 15)).toBe(1);
    expect(fadeWeight("blk", 20)).toBeCloseTo(0.8, 10);
  });
  test("5 games: points one third this season, steals one fifth, FG% by 75 attempts against 250", () => {
    const e = at(5);
    expect(e.pts).toBeCloseTo(20 / 3 + 10 * 2 / 3, 6);
    expect(e.stl).toBeCloseTo(0.2 * 1 + 0.8 * 2, 6);
    const w = 75 / (75 + 250);
    expect(e.fg_pct).toBeCloseTo(w * 0.5 + (1 - w) * 0.4, 6);
    expect(e.fgm!).toBeCloseTo(e.fga * e.fg_pct, 10);
  });
  test("15 games: points this season's only; steals still part last season's", () => {
    const e = at(15);
    expect(e.pts).toBeCloseTo(20, 6);
    expect(e.stl).toBeCloseTo(0.6 * 1 + 0.4 * 2, 6);
  });
  test("no game: last season alone; from untilGames: this season alone", () => {
    const none = estimateForm({ seasons: [line(REF, 70, 30, a(10, 2, 0.4, 15))] }, { reference: REF, current: CUR, horizon: "rest_of_season", recent: null }).averages!;
    expect(none.pts).toBeCloseTo(10, 6);
    const late = at(PAST_SEASON.untilGames);
    expect(late.stl).toBeCloseTo(1, 6);
    expect(late.fg_pct).toBeCloseTo(0.5, 6);
  });
});
