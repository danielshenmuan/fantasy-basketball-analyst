import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { withEspnReturnDates } from "../src/espn-return";

/**
 * Issue #118: Yahoo's API gives no expected return date, so the snapshot carries ESPN's injury feed. A player out with no date
 * takes ESPN's date when ESPN has one after today; every output says "ESPN return date". Week Mon 2026-12-14 to Sun 12-20,
 * today Wed 12-16, every team plays every other day.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const start = "2026-12-14", end = "2026-12-20", asOf = "2026-12-16";
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) days[addDays(start, i)] = TEAMS.filter((_, k) => (i + k) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const nm = (i: number) => fixture[i]!.name;
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const mineIdx = rank.slice(20, 30), [star, second, third, fourth] = mineIdx as [number, number, number, number];
const opponent = rank.slice(30, 40).map((i) => ({ name: nm(i) }));
const espnBack = "2026-12-18";
const base: Snapshot = {
  version: 1, generated_at: `${asOf}T06:20:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const snapshot: Snapshot = {
  ...base,
  injuries: { source: "espn", fetched_at: `${asOf}T06:20:00Z`, players: [
    { name: nm(star), team: teamOf(star), status: "Out", return_date: espnBack, body_part: "Calf" },
    { name: nm(second), team: teamOf(second), status: "Out", return_date: null },          // ESPN gives no date
    { name: nm(third), team: teamOf(third), status: "Out", return_date: "2026-12-10" },    // ESPN's date already past
    { name: nm(fourth), team: teamOf(fourth), status: "Out", return_date: "2027-01-07" },  // out for season on the host
  ] },
};
const roster = mineIdx.map((i) => (i === star || i === second || i === third ? { name: nm(i), injury: "OUT" } : i === fourth ? { name: nm(i), injury: "OFS" } : { name: nm(i) }));
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const };
const banked = { pts: 230, reb: 90, ast: 55, stl: 15, blk: 10, fg3m: 26, tov: 30, fgm: 85, fga: 180, ftm: 36, fta: 46 };
const gamesLeft = Object.fromEntries(TEAMS.map((t) => [t, Object.entries(days).filter(([d, ts]) => d >= asOf && d <= end && ts.includes(t)).length]));
const so_far = { you: banked, opponent: banked, games_left: gamesLeft };
const req = (r = roster) => ({ league, roster: r, as_of: asOf, matchup: { week_start: start, weeks: 400, lineup_slots: 10, opponent, so_far, daily: { from: asOf } } });
const analyze = (i: ReturnType<typeof req>, s: Snapshot) => analyzeLeague(i, s) as AnalyzeOutput;

describe("issue #118: ESPN return dates for OUT players with no date", () => {
  const out = analyze(req(), snapshot);
  const row = (i: number) => out.matchup!.rosters.you.find((x) => x.name === nm(i))!;

  test("ESPN's date is used for an OUT player with no date", () => {
    const { input, used } = withEspnReturnDates(req(), snapshot, asOf);
    expect(used).toEqual([{ name: nm(star), return_date: espnBack }]);
    expect(input.roster.find((r) => r.name === nm(star))!.return_date).toBe(espnBack);
    expect(req().roster.find((r) => r.name === nm(star))).not.toHaveProperty("return_date"); // request not changed in place
  });

  test("the same as the user giving that date", () => {
    const given = analyze(req(roster.map((r) => (r.name === nm(star) ? { ...r, return_date: espnBack } : r))), base);
    expect(out.matchup!.week_win_pct).toBe(given.matchup!.week_win_pct);
    expect(row(star).games_left).toBe(given.matchup!.rosters.you.find((x) => x.name === nm(star))!.games_left);
  });

  test("no ESPN date, a past ESPN date and out-for-season keep the current rule", () => {
    for (const i of [second, third]) expect(row(i).note).toBe("OUT with no return date: counted as out for the rest of this week and back next week (assumption)");
    const { input } = withEspnReturnDates(req(), snapshot, asOf);
    expect(input.roster.find((r) => r.name === nm(fourth))).not.toHaveProperty("return_date");
  });

  test('every output says "ESPN return date"', () => {
    const line = `ESPN return date used for ${nm(star)} Dec 18 (Yahoo gives no return date; ESPN injury report as of Dec 16).`;
    expect(out.assumptions[0]).toBe(line);
    expect(out.matchup!.assumptions[0]).toBe(line);
    expect(out.matchup!.card.notes).toContain(line);
    expect(out.team_card.notes).toContain(line);
    expect(row(star).note).toBe("OUT: ESPN return date Dec 18");
    expect(out.espn_return_dates).toEqual([{ name: nm(star), return_date: espnBack }]);
  });

  test("a date the user gives wins over ESPN's", () => {
    const { used } = withEspnReturnDates(req(roster.map((r) => (r.name === nm(star) ? { ...r, return_date: "2026-12-30" } : r))), snapshot, asOf);
    expect(used).toEqual([]);
  });

  test("an IL-slot player with no tag and other lists (league rosters) get it too", () => {
    const r = { ...req(), league_rosters: [{ team: "T2", players: [{ name: nm(star), status: "IL" }] }] };
    const { input, used } = withEspnReturnDates(r, snapshot, asOf);
    expect(input.league_rosters[0]!.players[0]!.return_date).toBe(espnBack);
    expect(used.length).toBe(1);
  });

  test("a file without injuries changes nothing", () => {
    const plain = analyzeLeague(req(), base) as typeof out;
    expect(plain.espn_return_dates).toBeUndefined();
    expect(plain.assumptions.some((a) => a.includes("ESPN return date"))).toBe(false);
  });
});
