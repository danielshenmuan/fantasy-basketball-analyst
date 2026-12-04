import { describe, expect, test } from "bun:test";
import { estimateForm, roleChange, type RecentWindow, type SnapshotRecent } from "../src/recent";
import { roleNote } from "../src/assess";
import { roleText } from "../src/card-picks";
import type { SeasonAverages, SeasonLine } from "../src/types";

/** Issue #62: a rookie (no last season) whose minutes jumped gets the minutes-change flag. */
const avg = (mpg: number): SeasonAverages => ({ pts: mpg / 2, reb: 5, ast: 3, stl: 1, blk: 0.5, fg3m: 1, fg_pct: 0.45, ft_pct: 0.8, turnovers: 2, fga: 12, fta: 3, fgm: 5.4, ftm: 2.4 });
const L = (season: string, gp: number, mpg: number): SeasonLine => ({ season, gp, mpg, averages: avg(mpg) });
const W = (gp: number, mpg: number): RecentWindow => ({ gp, mpg, averages: avg(mpg) } as RecentWindow);
const recent: SnapshotRecent = { season: "2026-27", through: "2026-12-03", windows: { last7: { days: 7, from: "2026-11-27" }, last15: { days: 15, from: "2026-11-19" } } };

describe("role change for a player with no last season (issue #62)", () => {
  test("season 19.5 mpg over 21 games, last 15 days 31 mpg over 6 games: flagged as an increase", () => {
    const cur = L("2026-27", 21, 19.5);
    const rc = roleChange({ recent: { last7: W(4, 30.5), last15: W(6, 31) } }, cur, undefined, recent);
    expect(rc).toBeDefined();
    expect(rc!.to_mpg).toBeGreaterThan(rc!.from_mpg);
    expect(rc!.window).toBe("last7");
    // The window's own games are left out: (21·19.5 − 4·30.5) / 17.
    expect(rc!.from_mpg).toBe(16.9);
    expect(rc!.vs).toBe("earlier");
    expect(roleText(rc!)).toBe("Minutes 17 → 31 (last 7 days)");
    expect(roleNote(rc!)).toContain("earlier this season");
  });
  test("only last15 qualifies: reported from it", () => {
    const rc = roleChange({ recent: { last7: W(1, 33), last15: W(6, 31) } }, L("2026-27", 21, 19.5), undefined, recent);
    expect(rc).toMatchObject({ window: "last15", to_mpg: 31, vs: "earlier" });
  });
  test("estimateForm sets role_change in basis for the rookie", () => {
    const e = estimateForm({ seasons: [L("2026-27", 21, 19.5)], recent: { last7: W(4, 30.5), last15: W(6, 31) } },
      { reference: "2025-26", current: "2026-27", horizon: "pickup", recent, seasonGames: 21 });
    expect(e.basis!.role_change).toMatchObject({ window: "last7", vs: "earlier" });
  });
  test("too few earlier games: compared with the whole season", () => {
    const rc = roleChange({ recent: { last15: W(6, 31) } }, L("2026-27", 8, 19.5), undefined, recent);
    expect(rc).toEqual({ from_mpg: 19.5, to_mpg: 31, window: "last15", vs: "season" });
  });
  test("a drop is flagged too, and a steady rookie is not", () => {
    expect(roleChange({ recent: { last15: W(6, 12) } }, L("2026-27", 21, 26), undefined, recent)).toMatchObject({ window: "last15", to_mpg: 12 });
    expect(roleChange({ recent: { last15: W(6, 21) } }, L("2026-27", 21, 19.5), undefined, recent)).toBeUndefined();
  });
});
