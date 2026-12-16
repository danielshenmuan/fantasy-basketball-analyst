import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput } from "../src";
import { mine, other, ref, snapshot } from "./daily-moves.fixture";

/**
 * Issue #158: with named lineup slots a player sent with no positions could only fill UTIL, so a 48-game opponent came out
 * as a 14-game one and the card looked confident. The run now stops and names the players; nothing is shown.
 */
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"];
const withPos = (p: Parameters<typeof ref>[0]) => ({ ...ref(p), positions: "PG,SG" });
const run = (roster: unknown[], opponent: unknown[]) =>
  analyzeLeague({ league: { teams: 12, roster_spots: 13, slots: SLOTS, format: "h2h_each_category" }, as_of: "2026-11-25", roster,
    matchup: { opponent, weeks: 50 } } as AnalyzeInput, snapshot);

describe("#158 missing positions stop a matchup with named slots", () => {
  test("opponent players without positions are named, and no result is returned", () => {
    expect(() => run(mine.map(withPos), other.map(ref))).toThrow(/positions_missing.*the opponent: /);
  });
  test("both rosters are named when both are missing", () => {
    expect(() => run(mine.map(ref), other.map(ref))).toThrow(/your roster: .*; the opponent: /);
  });
  test("a player in an IL slot needs none", () => {
    const m = mine.map(withPos), o = other.map(withPos);
    o[0] = { ...o[0]!, positions: undefined as never, status: "IL" } as never;
    expect(() => run(m, o)).not.toThrow(/positions_missing/);
  });
  test("with positions on everyone it runs", () => {
    expect(() => run(mine.map(withPos), other.map(withPos))).not.toThrow(/positions_missing/);
  });
  test("without named slots nothing changes", () => {
    expect(() => analyzeLeague({ league: { teams: 12, roster_spots: 13, format: "h2h_each_category" }, as_of: "2026-11-25", roster: mine.map(ref),
      matchup: { lineup_slots: 10, opponent: other.map(ref), weeks: 50 } } as AnalyzeInput, snapshot)).not.toThrow();
  });
});
