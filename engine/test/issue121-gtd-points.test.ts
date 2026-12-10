import { describe, expect, test } from "bun:test";
import { analyzeLeague, renderStreamingCard } from "../src";
import { renderMatchupCard } from "../src/card";
import { GTD_POINTS_GAP } from "../src/gtd";
import { snapshot, starters, earlyBench, lateBench, other, free, ref, nm, day, fixture, teamOf, EARLY } from "./daily-moves.fixture";

/**
 * Issue #121: points leagues run the #76 game-time-decision check on the week win chance: "X GTD: 48% if he plays, 44% if he
 * sits." when the two differ by GTD_POINTS_GAP points or more, and "If X is ruled out, start Y." with daily lineups.
 * Fixture: early teams play Mon 11-23 (today), late teams do not.
 */
const SCORING = { PTS: 1, REB: 1.2, AST: 1.5, STL: 3, BLK: 3, TO: -1 };
const proxy = (a: (typeof fixture)[number]["averages"]) => a.pts + 1.2 * a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk - a.turnovers;
const early = fixture.map((p, i) => ({ i, v: proxy(p.averages) })).sort((a, b) => b.v - a.v).map((x) => x.i).filter((i) => EARLY.includes(teamOf(i)));
type R = { name: string; injury?: string };
// Points spread wide between rosters; seven of the opponent's players make a close matchup (about 45% to win for the plain team).
const run = (team: number[], gtd: number, lg: object = { lineup_lock: "daily" }, daily: object | null = {}, opp = other.slice(0, 7)) =>
  (analyzeLeague({ league: { teams: 12, roster_spots: 13, format: "points", scoring: SCORING, ...lg }, roster: team.map((i): R => (i === gtd ? { name: nm(i), injury: "GTD" } : ref(i))), as_of: day(0),
    matchup: { week_start: day(0), weeks: 1500, lineup_slots: 10, opponent: opp.map(ref), ...(daily ? { daily } : {}) } } as never, snapshot) as any).matchup!;
const lateBenchTeam = (star: number) => [star, ...starters.slice(1, 10), ...lateBench.slice(3, 6)];

describe("issue #121: GTD check in points leagues", () => {
  test("a GTD starter with a game today: both win chances and the backup, on the matchup, lineup and streaming cards", () => {
    const star = early[0]!;
    const team = [star, ...starters.slice(1, 10), ...earlyBench];
    const m = run(team, star, { lineup_lock: "daily" }, { stream: { candidates: free.slice(0, 3).map(ref), adds_left: 1 } });
    expect(m.expected_points).toBeDefined();
    const g = m.gtd![0]!;
    expect(g).toMatchObject({ name: nm(star), tag: "GTD", measure: "week_win_pct", date: day(0), show_both: true });
    expect(g.plays).toBe(m.daily!.baseline_week_win_pct);
    expect(g.plays - g.sits).toBeGreaterThanOrEqual(GTD_POINTS_GAP);
    expect(earlyBench.map(nm)).toContain(g.backup!);
    const both = `${nm(star)} GTD: ${g.plays}% if he plays, ${g.sits}% if he sits.`;
    const backup = `If ${nm(star)} is ruled out, start ${g.backup}.`;
    expect(g.lines).toEqual([both, backup]);
    expect(m.card.notes).toEqual([both, backup]);
    expect(renderMatchupCard(m.card)).toContain(both);
    expect(m.lineup_card!.notes).toEqual(expect.arrayContaining([both, backup]));
    expect(m.streaming_card!.notes).toEqual(expect.arrayContaining([both, backup]));
    expect(renderStreamingCard(m.streaming_card!)).toContain(backup);
  }, 120000);

  test("a weak GTD player whose sitting barely moves the win chance: no numbers", () => {
    const p = early[early.length - 1]!;
    const m = run(lateBenchTeam(p), p);
    const g = m.gtd![0]!;
    expect(g.plays - g.sits).toBeLessThan(GTD_POINTS_GAP);
    expect(g.lines.some((l) => l.includes("if he plays"))).toBe(false);
  }, 120000);

  test("weekly lineups: scored on his next game from the weekly win chance, no backup line", () => {
    const star = early[0]!;
    const m = run([...starters.slice(0, 9), star, ...earlyBench], star, {}, null);
    const g = m.gtd![0]!;
    expect(g.measure).toBe("week_win_pct");
    expect(g.plays).toBe(m.week_win_pct);
    expect(g.date).toBe(day(0));
    expect(g.backup).toBeUndefined();
  }, 120000);

  test("untagged: no check", () => {
    const m = run(lateBenchTeam(early[0]!), -1);
    expect(m.gtd).toBeUndefined();
    expect(m.card.notes).toBeUndefined();
  }, 120000);
});
