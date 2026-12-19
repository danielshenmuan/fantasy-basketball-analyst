import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { estimateForm, VALUE_MIN_GAMES, type SnapshotRecent } from "../src/recent";
import type { SeasonLine } from "../src/types";

/**
 * Issue #103: back from a missed season, a recent window of fewer than VALUE_MIN_GAMES ramp-up games is left out of
 * the estimate (issue #96; since ADR 0008 every source needs that many), so `role_change` must not be read from it either: the flag and the value use the same windows.
 */
const snap = JSON.parse(readFileSync(new URL("../../skills/team-check/data/snapshot.json", import.meta.url), "utf8"));
const hali = snap.players.find((p: { name: string }) => p.name === "Tyrese Haliburton");
const recent: SnapshotRecent = snap.recent;
const o = { reference: "2025-26", current: "2026-27", horizon: "rest_of_season" as const, recent, seasonGames: 20 };

/** The reported shape: 6 games this season, the last 2 (in every window) at 18.5 MPG, 32.9 MPG in 2024-25. */
function shape(windowGames: number, seasonMpg = 29.0) {
  const w = { ...hali.recent.last7, gp: windowGames, mpg: 18.5 };
  const seasons = hali.seasons.map((s: SeasonLine) => (s.season === "2026-27" ? { ...s, gp: 6, mpg: seasonMpg } : s));
  return { ...hali, seasons, recent: { last7: w, last15: w, last30: w } };
}

describe("missed-season role change uses the valuation's windows (issue #103)", () => {
  test("two ramp-up games: left out of the basis and not reported as a minutes drop", () => {
    const e = estimateForm(shape(2), o);
    expect(e.basis!.basis).toBe("season+2024-25");
    expect(e.basis!.missed_season).toEqual({ season: "2025-26", from: "2024-25" });
    expect(e.basis!.games.last7).toBe(2);
    expect(e.basis!.role_change).toBeUndefined();
  });
  test("a season-to-date drop of 10+ MPG is still reported, from the season window that is in the basis", () => {
    const e = estimateForm(shape(2, 21.0), o);
    expect(e.basis!.basis).toBe("season+2024-25");
    expect(e.basis!.role_change).toEqual({ from_mpg: 32.9, to_mpg: 21, window: "season", vs: "last_season" });
  });
  test(`${VALUE_MIN_GAMES} games back: the window is in the basis and its drop is reported`, () => {
    const e = estimateForm(shape(VALUE_MIN_GAMES), o);
    expect(e.basis!.basis.split("+")).toContain("last7");
    expect(e.basis!.role_change).toEqual({ from_mpg: 32.9, to_mpg: 18.5, window: "last7", vs: "last_season" });
  });
  test("a player who did not miss last season keeps a two-game window flag", () => {
    const p = shape(2);
    const e = estimateForm({ ...p, seasons: [p.seasons[0], { ...p.seasons[1], season: "2025-26" }] }, o);
    expect(e.basis!.missed_season).toBeUndefined();
    expect(e.basis!.role_change?.window).toBe("last7");
  });
});
