import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { estimateForm, missedSeasonNote, type SnapshotRecent } from "../src/recent";
import type { SeasonAverages, SeasonLine } from "../src/types";

/**
 * Issue #96: a player who missed last season (Haliburton: no 2025-26) is valued from his season before it (2024-25) with this
 * season's few games, and a one-game return window does not move the estimate. Since ANA-223/224 (ADR 0008) the season before
 * is simply the two-seasons-ago source (weight 0.5) and every window needs 3 games.
 */
const snap = JSON.parse(readFileSync(new URL("../../skills/team-check/data/snapshot.json", import.meta.url), "utf8"));
const hali = snap.players.find((p: { name: string }) => p.name === "Tyrese Haliburton");
const recent: SnapshotRecent = snap.recent;
const o = (horizon: "pickup" | "rest_of_season") => ({ reference: "2025-26", current: "2026-27", horizon, recent, seasonGames: 20 });
const line = (s: string): SeasonAverages => hali.seasons.find((x: SeasonLine) => x.season === s).averages;

describe("missed last season (issue #96)", () => {
  test("the bundled snapshot has the case: no 2025-26, five games this season, a one-game 16-minute window", () => {
    expect(hali.seasons.map((s: SeasonLine) => s.season)).toEqual(["2026-27", "2024-25", "2023-24"]);
    expect(hali.recent.last7.gp).toBe(1);
  });
  for (const h of ["pickup", "rest_of_season"] as const) {
    test(`${h}: this season and 2024-25 at weight 0.5; the one-game windows are left out`, () => {
      const e = estimateForm(hali, o(h));
      expect(e.seasonsUsed).toEqual(["2026-27", "2024-25"]);
      expect(e.basis!.basis).toBe("season+2024-25");
      expect(e.basis!.missed_season).toEqual({ season: "2025-26", from: "2024-25" });
      const old = line("2024-25"), now = line("2026-27");
      expect(e.averages!.ast).toBeCloseTo((1 * now.ast + 0.5 * old.ast) / 1.5, 9);
      expect(e.averages!.stl).toBeCloseTo((1 * now.stl + 0.5 * old.stl) / 1.5, 9);
      expect(e.basis!.mpg).toBeGreaterThan(30);
      expect(e.confidence).toBe("medium");
    });
  }
  test("note on the player", () => {
    const e = estimateForm(hali, o("rest_of_season"));
    expect(missedSeasonNote(e.basis)).toBe("Missed 2025-26: valued from 2024-25 and 5 games this season.");
  });
  test("a player who played last season: last season counts at weight 1 and no missed-season note", () => {
    const p = { ...hali, seasons: [hali.seasons[0], { ...hali.seasons[1], season: "2025-26" }] };
    const e = estimateForm(p, o("pickup"));
    expect(e.basis!.basis).toBe("season+2025-26");
    expect(e.basis!.missed_season).toBeUndefined();
  });
  test("a short last season counts once it has 3 games; under 3 it is missed and the season before carries the past", () => {
    const at = (gp: number) => estimateForm({ ...hali, seasons: [hali.seasons[0], { ...hali.seasons[1], season: "2025-26", gp }, hali.seasons[1]] }, o("rest_of_season"));
    expect(at(8).basis!.basis).toBe("season+2025-26+2024-25");
    expect(at(8).basis!.missed_season).toBeUndefined();
    expect(at(2).basis!.basis).toBe("season+2024-25");
    expect(at(2).basis!.missed_season).toEqual({ season: "2025-26", from: "2024-25" });
  });
  test("no game this season: 2024-25 (with 2023-24 three seasons back left out), with the note", () => {
    const e = estimateForm({ seasons: hali.seasons.slice(1) }, o("rest_of_season"));
    expect(e.seasonsUsed).toEqual(["2024-25"]);
    expect(missedSeasonNote(e.basis)).toBe("Missed 2025-26: valued from 2024-25.");
  });
});
