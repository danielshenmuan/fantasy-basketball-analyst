import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import { renderOutlookCard, titleNote } from "../src/card-outlook";
import { day, EARLY, LATE, mine, nm, ref, snapshot as base, free, earlyBench } from "./daily-moves.fixture";

/**
 * Issue #186: a move can raise the title chance while the projected wins stay flat. Reproduced with made-up data: in the
 * regular-season weeks only the early teams play, in the playoff weeks the late teams play too. A late-team free agent added
 * for a bench player who never gets a counted slot changes nothing in the regular season and plays every idle day in the
 * playoffs, where rounds are simulated against a typical team in those weeks. Expected behaviour; the card now says why.
 */
const REG = 6;
const days: Record<string, string[]> = {};
for (let i = 0; i < 7 * (REG + 1 + 3); i++) days[day(i)] = [0, 2, 4].includes(i % 7) ? EARLY : i >= 7 * (REG + 1) ? LATE : [];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const remaining = Array.from({ length: REG }, (_, k) => ({ week_start: day(7 + 7 * k) }));
const o = analyzeLeague({
  league: { teams: 12, roster_spots: 13, lineup_lock: "daily" }, as_of: "2026-11-25", roster: mine.map(ref), seed: 1,
  outlook: {
    record: { wins: 5, losses: 5 }, remaining, playoffs: { teams: 6, first_week: day(7 + 7 * REG) },
    standings: Array.from({ length: 11 }, (_, i) => ({ team: `T${i}`, wins: 5, losses: 5 })), weeks: 400, runs: 4000,
    move: { add: { name: nm(free[0]!) }, drop: nm(earlyBench[2]!) },
  },
} as AnalyzeInput, snapshot).outlook!;

describe("issue #186: title chance up, projected wins flat", () => {
  test("reproduced: the move leaves the regular season alone and helps in the playoff weeks", () => {
    const m = o.move!;
    expect(m.delta_wins).toBe(0);
    expect(m.week_delta_points).toBe(0);
    expect(m.delta_title_points!).toBeGreaterThanOrEqual(1);
    expect(m.round_delta_points!).toBeGreaterThan(0);
    expect(m.round_week_win_pct!.every((x, k) => x > o.playoffs!.round_week_win_pct![k]!)).toBe(true);
  });
  test("the card says why the title chance moves on its own", () => {
    const note = o.card!.move!.title_note!;
    expect(note).toContain("The title chance goes up while the projected wins stay about flat");
    expect(note).toContain(`+${o.move!.round_delta_points!.toFixed(1)} points a round`);
    expect(renderOutlookCard(o.card!)).toContain("playoff rounds are played against a typical team in the playoff weeks");
  });
  test("no note when the title chance barely moves or moves with the projected wins", () => {
    const m = { delta_wins: 0, delta_title_points: 1.8, week_delta_points: 0, round_delta_points: 3 };
    expect(titleNote(m)).toBeDefined();
    expect(titleNote({ ...m, delta_title_points: 0.6 })).toBeUndefined();
    expect(titleNote({ ...m, delta_wins: 0.8 })).toBeUndefined();
    expect(titleNote({ ...m, delta_wins: -0.6 })).toContain("while the projected wins go down");
    expect(titleNote({ delta_wins: 0, delta_title_points: 2 })).toBeUndefined();
  });
});
