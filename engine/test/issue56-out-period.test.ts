import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays, availabilityFromHost, nextMonday } from "../src/availability";

/**
 * Issue #56: in a two-week matchup period an OUT tag with no return date means out for this matchup (back after the period
 * ends), not back on the calendar Monday inside it. The period runs Mon 2026-11-30 to Sun 12-13 (the NBA Cup period); today is
 * Fri 12-04. Every team plays every other day.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const start = "2026-11-30", end = "2026-12-13", asOf = "2026-12-04";
const day = (n: number) => addDays(start, n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 21; i++) days[day(i)] = TEAMS.filter((_, k) => (i + k) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${asOf}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
// Ten players and ten lineup slots: every player who plays a day is counted, as the host's "Remaining" counts them.
const mineIdx = rank.slice(20, 30), star = mineIdx[0]!;
const roster = mineIdx.map((i) => (i === star ? { name: nm(i), injury: "OUT" } : { name: nm(i) }));
const opponent = rank.slice(30, 40).map((i) => ({ name: nm(i) }));
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const, matchup_periods: [{ start, end }] };
const banked = { pts: 380, reb: 150, ast: 90, stl: 26, blk: 16, fg3m: 44, tov: 50, fgm: 140, fga: 300, ftm: 60, fta: 76 };
const gamesLeft = Object.fromEntries(TEAMS.map((t) => [t, Object.entries(days).filter(([d, ts]) => d >= asOf && d <= end && ts.includes(t)).length]));
const so_far = { you: banked, opponent: banked, games_left: gamesLeft };
const run = (r = roster, lg: object = {}) =>
  analyze({ league: { ...league, ...lg }, roster: r, as_of: asOf, matchup: { week_start: start, weeks: 400, lineup_slots: 10, opponent, so_far, daily: { from: asOf } } }, snapshot).matchup!;
/** The host's "Remaining": games from today to the period end for every player not counted out. */
const hostRemaining = (idx: number[]) => idx.reduce((s, i) => s + Object.entries(days).filter(([d, t]) => d >= asOf && d <= end && t.includes(teamOf(i))).length, 0);

describe("issue #56: OUT with no return date in a two-week period", () => {
  const m = run();
  test("he is out for the whole rest of the period, not back on Monday Dec 7", () => {
    const row = m.rosters.you.find((x) => x.name === nm(star))!;
    expect(row.games_left).toBe(0);
    expect(row.games_lost).toBe(gamesLeft[teamOf(star)]);
    expect(row.note).toBe("OUT, no return date: counted out for this matchup (through Dec 13)");
    expect(row.note).not.toContain("next week");
  });
  test("games left match the host's Remaining count (OUT counted as not playing)", () => {
    expect(m.daily!.inputs.games_left.you).toBe(hostRemaining(mineIdx.filter((i) => i !== star)));
  });
  test("the same as giving a return date after the period", () => {
    const given = run(roster.map((r) => (r.name === nm(star) ? { ...r, return_date: addDays(end, 1) } : r)));
    expect(m.daily!.baseline_week_win_pct).toBe(given.daily!.baseline_week_win_pct);
    expect(m.daily!.inputs.games_left).toEqual(given.daily!.inputs.games_left);
    expect(m.week_win_pct).toBe(given.week_win_pct);
  });
  test("a one-week matchup keeps the old rule: back next Monday, worded as before", () => {
    const w = analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily" }, roster, as_of: asOf, matchup: { week_start: start, weeks: 400, lineup_slots: 10, opponent, so_far, daily: { from: asOf } } }, snapshot).matchup!;
    const row = w.rosters.you.find((x) => x.name === nm(star))!;
    expect(row.note).toBe("OUT with no return date: counted as out for the rest of this week and back next week (assumption)");
  });
  test("the rule itself: inside a long period, back the day after it ends; otherwise the Monday after today", () => {
    expect(availabilityFromHost("OUT", undefined, asOf, null, { start, end }).av!.returnDate).toBe("2026-12-14");
    expect(availabilityFromHost("OUT", undefined, asOf, null).av!.returnDate).toBe(nextMonday(asOf));
    // A period that has not started yet does not stretch today's tag.
    expect(availabilityFromHost("OUT", undefined, "2026-11-25", null, { start, end }).av!.returnDate).toBe(start);
    // A given return date wins.
    expect(availabilityFromHost("OUT", "2026-12-09", asOf, null, { start, end }).av!.returnDate).toBe("2026-12-09");
  });
  test("streaming in the period counts him out too: no add date or drop treats him as back", () => {
    const fa = rank.slice(40, 46).map((i) => ({ name: nm(i) }));
    const s = analyze({ league, roster, as_of: asOf, matchup: { week_start: start, weeks: 400, lineup_slots: 10, opponent, so_far, daily: { from: asOf, stream: { candidates: fa, adds_left: 2 } } } }, snapshot).matchup!.daily!;
    const grid = s.lineup_grid.players.find((x) => x.name === nm(star))!;
    expect(grid.cells.every((c) => c.state === "out" || c.state === "no_game")).toBe(true);
  });
});

describe("issue #56: waivers in a two-week period", () => {
  test("the waiver note names the period end", () => {
    const fa = rank.slice(40, 46).map((i) => ({ name: nm(i) }));
    const w = analyze({ league, roster, as_of: asOf, waiver: { lineup_slots: 10, weeks: 300, candidates: fa } }, snapshot).waiver!;
    expect(w.injury_notes).toContain(`${nm(star)}: OUT, no return date: counted out for this matchup (through Dec 13)`);
  });
});
