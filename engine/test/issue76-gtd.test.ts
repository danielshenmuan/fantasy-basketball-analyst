import { describe, expect, test } from "bun:test";
import { analyze, renderStreamingCard } from "../src";
import { renderMatchupCard } from "../src/card";
import { snapshot, starters, earlyBench, lateBench, other, free, ref, nm, day, fixture, teamOf, EARLY } from "./daily-moves.fixture";

/**
 * Issue #76: a GTD player is also scored as sitting (today with daily lineups); both numbers only when they differ by 0.2
 * expected category wins or more, and "If X is ruled out, start Y." when a bench player with a game today would start for him.
 * Fixture: early teams play Mon 11-23 (today), late teams do not.
 */
const proxy = (a: (typeof fixture)[number]["averages"]) => a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk + 1.5 * a.fg3m - 1.5 * a.turnovers;
const early = fixture.map((p, i) => ({ i, v: proxy(p.averages) })).sort((a, b) => b.v - a.v).map((x) => x.i).filter((i) => EARLY.includes(teamOf(i)));
type R = { name: string; injury?: string };
const run = (team: number[], gtd: number, lg: object = { lineup_lock: "daily" }, daily: object | null = {}) =>
  analyze({ league: { teams: 12, roster_spots: 13, format: "h2h_each_category", ...lg }, roster: team.map((i): R => (i === gtd ? { name: nm(i), injury: "GTD" } : ref(i))), as_of: day(0),
    matchup: { week_start: day(0), weeks: 1500, lineup_slots: 10, opponent: other.map(ref), ...(daily ? { daily } : {}) } } as never, snapshot).matchup!;
// Bench players on late teams: no game today, so nobody can start for him.
const lateBenchTeam = (star: number) => [star, ...starters.slice(1, 10), ...lateBench.slice(3, 6)];

describe("issue #76: GTD both numbers", () => {
  test("a gap of 0.2 or more: both numbers, on the matchup, lineup and streaming cards", () => {
    const star = early[0]!;
    const m = run(lateBenchTeam(star), star, { lineup_lock: "daily" }, { stream: { candidates: free.slice(0, 3).map(ref), adds_left: 1 } });
    const g = m.gtd![0]!;
    expect(g).toMatchObject({ name: nm(star), tag: "GTD", date: day(0), show_both: true });
    expect(g.plays - g.sits).toBeGreaterThanOrEqual(0.2);
    const line = `${nm(star)} GTD: ${g.plays.toFixed(2)} if he plays, ${g.sits.toFixed(2)} if he sits.`;
    expect(g.lines).toEqual([line]);
    expect(m.card.notes).toEqual([line]);
    expect(renderMatchupCard(m.card)).toContain(line);
    expect(m.lineup_card!.notes).toContain(line);
    expect(m.streaming_card!.notes).toContain(line);
    expect(renderStreamingCard(m.streaming_card!)).toContain(line);
  }, 120000);
  test("a gap under 0.2: nothing shown", () => {
    const p = early[2]!;
    const m = run(lateBenchTeam(p), p);
    const g = m.gtd![0]!;
    expect(g.plays - g.sits).toBeLessThan(0.2);
    expect(g.lines).toEqual([]);
    expect(m.card.notes).toBeUndefined();
    expect(m.lineup_card!.notes).toEqual([]);
  }, 120000);
  test("untagged: no check, and the numbers are the same as before", () => {
    const team = lateBenchTeam(early[2]!);
    const m = run(team, -1);
    expect(m.gtd).toBeUndefined();
    expect(m.card.notes).toBeUndefined();
  }, 120000);
});

describe("issue #76: today's backup", () => {
  test("a bench player with a game today who would not otherwise start: one line", () => {
    const team = [...starters, ...earlyBench];
    const m = run(team, starters[9]!);
    const g = m.gtd![0]!;
    expect(g.backup).toBeDefined();
    expect(earlyBench.map(nm)).toContain(g.backup!);
    expect(g.lines).toContain(`If ${nm(starters[9]!)} is ruled out, start ${g.backup}.`);
    expect(m.lineup_card!.notes).toContain(`If ${nm(starters[9]!)} is ruled out, start ${g.backup}.`);
  }, 120000);
  test("no bench player with a game today: no backup line", () => {
    const star = early[0]!;
    const g = run(lateBenchTeam(star), star).gtd![0]!;
    expect(g.backup).toBeUndefined();
    expect(g.lines.some((l) => l.startsWith("If "))).toBe(false);
  }, 120000);
  test("weekly lineups: scored on his next game, no backup line", () => {
    const star = early[0]!;
    const m = run([...starters.slice(0, 9), star, ...earlyBench], star, {}, null);
    const g = m.gtd![0]!;
    expect(g.date).toBe(day(0));
    expect(g.backup).toBeUndefined();
  }, 120000);
});
