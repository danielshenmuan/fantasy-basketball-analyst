import { describe, expect, test } from "bun:test";
import { analyze } from "../src";
import { snapshot, lateBench, other, free, ref, nm, day, starters, earlyBench } from "./daily-moves.fixture";

/**
 * Issue #64: the rest-of-season drop cost uses daily lineups (a bench player starts on days a starter has no game), so it
 * depends on who is dropped. Fixture: ten starters on "early" teams (Mon, Wed, Fri); a late-team bench player plays every
 * idle day, an early-team bench player never gets a counted slot.
 */
const roster = [...starters.slice(0, 10), earlyBench[0]!, lateBench[3]!, lateBench[4]!].map(ref);
const run = (lg: object, stream: object) =>
  analyze({ league: { teams: 12, roster_spots: 13, format: "h2h_each_category", ...lg }, roster, as_of: day(0),
    matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), daily: { stream: { candidates: free.slice(0, 3).map(ref), adds_left: 1, ...stream } } } } as never, snapshot).matchup!.daily!.streaming!;
const costOf = (lg: object, drop: number) => run(lg, { droppable: [nm(drop)] }).moves.find((m) => m.drop === nm(drop))!.drop_cost!.delta_categories!;

describe("issue #64: drop cost with daily lineups", () => {
  test("a bench player with games on the starters' off-days has a real rest-of-season cost", () => {
    expect(costOf({ lineup_lock: "daily" }, lateBench[4]!)).toBeLessThanOrEqual(-0.05); // -0.09 on Fantasy Value (issue #127); before #64 it was 0.00
  }, 120000);
  test("the cost differs by who is dropped: the off-day starter costs more than a bench player who never plays", () => {
    const late = costOf({ lineup_lock: "daily" }, lateBench[4]!), early = costOf({ lineup_lock: "daily" }, earlyBench[0]!);
    expect(early).toBeGreaterThan(late + 0.2);
  }, 120000);
  test("a daily matchup request without league.lineup_lock still costs drops on daily lineups (before: 0.00 for every bench drop)", () => {
    expect(costOf({}, lateBench[4]!)).toBe(costOf({ lineup_lock: "daily" }, lateBench[4]!));
    expect(costOf({}, lateBench[4]!)).toBeLessThanOrEqual(-0.05); // -0.09 on Fantasy Value (issue #127); before #64 it was 0.00
  }, 120000);
  test("each drop candidate side by side for the best streamer: gain this matchup and season cost", () => {
    const s = run({ lineup_lock: "daily" }, { droppable: [nm(earlyBench[0]!), nm(lateBench[3]!), nm(lateBench[4]!)] });
    const o = s.drop_options!;
    expect(o.length).toBe(3);
    expect(new Set(o.map((x) => x.drop))).toEqual(new Set([nm(earlyBench[0]!), nm(lateBench[3]!), nm(lateBench[4]!)]));
    // The first option is the move shown, with the same numbers.
    expect(o[0]!.drop).toBe(s.moves[0]!.drop);
    expect(o[0]!.delta_categories).toBe(s.moves[0]!.delta_categories!);
    expect(o[0]!.drop_cost).toEqual(s.moves[0]!.drop_cost!);
    expect(o.every((x) => typeof x.delta_categories === "number" && x.drop_cost)).toBe(true);
    expect(new Set(o.map((x) => x.drop_cost!.delta_categories)).size).toBeGreaterThan(1);
  }, 120000);
});

describe("issue #64: the team check in a daily-lock league says it does not value one player (bench counted since #209)", () => {
  test("daily: the note; weekly or unset: none", () => {
    const tc = (lg: object) => analyze({ league: { teams: 12, roster_spots: 13, ...lg }, roster } as never, snapshot).percentile_basis;
    expect(tc({ lineup_lock: "daily" }).daily_lineups_note).toMatch(/^Every active player counts here, bench included/);
    expect(tc({ lineup_lock: "weekly" }).daily_lineups_note).toBeUndefined();
    expect(tc({}).daily_lineups_note).toBeUndefined();
  });
});
