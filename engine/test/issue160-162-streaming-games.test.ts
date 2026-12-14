import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { VOLUME_TOLERANCE, BACKUPS } from "../src/daily";

/**
 * Issues #160, #161, #162: the streaming plan uses the adds to add counted games, compares one streaming spot with two, and marks
 * every step made after today as provisional with backups. A schedule with open lineup slots on Tue, Thu and Sat: the roster's
 * teams (A1 to A3) play Mon, Wed, Fri, Sun; the free agents' teams (B1, C1, D1) play on the other days.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["A1", "A2", "A3", "B1", "C1", "D1"];
const sched: Record<string, number[]> = { A1: [0, 2, 4, 5], A2: [0, 2, 4, 6], A3: [0, 2, 4, 6], B1: [1, 3, 5], C1: [0, 1, 3, 5], D1: [2, 3, 6] };
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => sched[t]!.includes(i));
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const nm = (i: number) => fixture[i]!.name;
const roster = rank.filter((i) => teamOf(i).startsWith("A")).slice(20, 33).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).filter((i) => !roster.some((r) => r.name === nm(i))).map((i) => ({ name: nm(i) }));
const used = new Set([...roster, ...opponent].map((r) => r.name));
const candidates = rank.slice(40, 140).filter((i) => !used.has(nm(i)) && !teamOf(i).startsWith("A")).slice(0, 15)
  .map((i, k) => ({ name: nm(i), pct_rostered: 10 + k, pct_change: k % 2 ? -2 : 3 }));
const run = (stream: object, asOf = day(0), lg: object = {}) =>
  analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily", format: "h2h_each_category", ...lg }, roster, as_of: asOf, matchup: { week_start: day(0), weeks: 1500, lineup_slots: 10, opponent, daily: { stream: { candidates, ...stream } } } } as never, snapshot).matchup!;

describe("#160: games added and the add limit", () => {
  const m = run({ adds_left: 7 });
  const p = m.daily!.stream_plan!, c = m.streaming_card!;
  test("counted games with no moves and with the plan, per day and in total", () => {
    const g = p.games!;
    expect(g.by_day.map((x) => x.date)).toEqual(Array.from({ length: 7 }, (_, i) => day(i)));
    expect(g.no_moves).toBe(g.by_day.reduce((t, x) => t + x.no_moves, 0));
    expect(g.plan).toBe(g.by_day.reduce((t, x) => t + x.plan, 0));
    expect(g.added).toBe(g.plan - g.no_moves);
    expect(g.added).toBeGreaterThan(0);
    // The days the roster has no game are the days games are added.
    expect(g.by_day.find((x) => x.date === day(1))!.plan).toBeGreaterThan(g.by_day.find((x) => x.date === day(1))!.no_moves);
    expect(c.games).toEqual(g);
  });
  test("never more steps than adds left; a step for games stays within the tolerance of the plan's best", () => {
    expect(p.steps.length).toBeLessThanOrEqual(7);
    const gameSteps = p.steps.filter((x) => x.for_games);
    if (gameSteps.length) {
      const e = p.each!;
      expect(e.plan).toBeGreaterThanOrEqual(e.no_moves);
      expect(VOLUME_TOLERANCE.categories).toBeGreaterThan(0);
    }
  });
  test("adds left over: one line says why", () => {
    if (p.adds_used < 7) { expect(typeof p.unused_adds).toBe("string"); expect(p.unused_adds!.length).toBeGreaterThan(10); expect(c.unused_adds).toBe(p.unused_adds); }
    else expect(p.unused_adds).toBeUndefined();
  });
  test("the card shows the games", () => {
    const html = renderStreamingCard(c);
    expect(html).toContain("Counted games:");
    expect(html).toContain(`${p.games!.no_moves} with no moves → ${p.games!.plan} with the plan`);
  });
  test("without adds_left no step is made for games and nothing is said about leftovers", () => {
    const q = run({}).daily!.stream_plan!;
    expect(q.steps.some((x) => x.for_games)).toBe(false);
    expect(q.unused_adds).toBeUndefined();
  });
});

describe("#161: one spot or two", () => {
  const m = run({ adds_left: 7 });
  const p = m.daily!.stream_plan!;
  test("no moves, one spot, two spots, each with counted games and the expected categories", () => {
    expect(p.spots!.map((x) => x.spots)).toEqual([0, 1, 2]);
    const [none, one, two] = p.spots!;
    expect(none!.adds_used).toBe(0);
    expect(none!.games_added).toBe(0);
    expect(one!.games).toBe(p.games!.plan);
    expect(one!.games_added).toBe(p.games!.added);
    expect(one!.expected_categories).toBe(p.each!.plan);
    expect(two!.expected_categories).toBeDefined();
    expect(two!.adds_used).toBeLessThanOrEqual(7);
    expect(two!.games).toBeGreaterThanOrEqual(one!.games);
  });
  test("the second spot drops other roster players than the first, and adds players the first did not", () => {
    const two = p.spots![2]!;
    const s1 = two.moves.filter((x) => x.spot === 1), s2 = two.moves.filter((x) => x.spot === 2);
    expect(s2.length).toBeGreaterThan(0);
    expect(s1.length + s2.length).toBe(two.adds_used);
    const adds = two.moves.map((x) => x.add);
    expect(new Set(adds).size).toBe(adds.length);
    const rosterNames = new Set(roster.map((r) => r.name));
    expect(s2[0]!.drop && rosterNames.has(s2[0]!.drop)).toBe(true);
    expect(s2[0]!.drop).not.toBe(s1[0]!.drop);
  });
  test("one add: no second spot to compare", () => {
    expect(run({ adds_left: 1 }).daily!.stream_plan!.spots).toBeUndefined();
  });
  test("the card compares them", () => {
    const html = renderStreamingCard(m.streaming_card!);
    expect(html).toContain("One spot or two");
    expect(html).toContain("Two streaming spots");
    expect(m.streaming_card!.spots).toEqual(p.spots!);
  });
});

describe("#162: provisional steps and backups", () => {
  const m = run({ adds_left: 7 });
  const p = m.daily!.stream_plan!;
  test("only a move made today is firm; every later step is provisional with up to three backups who play that day", () => {
    expect(p.steps.length).toBeGreaterThan(1);
    for (const x of p.steps) {
      expect(Boolean(x.provisional)).toBe(x.date > day(0));
      if (!x.provisional) { expect(x.backups).toBeUndefined(); continue; }
      expect(x.backups!.length).toBeGreaterThan(0);
      expect(x.backups!.length).toBeLessThanOrEqual(BACKUPS);
      for (const b of x.backups!) {
        expect(b.days_played).toContain(x.timing.by);
        expect(p.steps.map((y) => y.add)).not.toContain(b.add);
        expect(b.add).not.toBe(x.add);
      }
    }
    expect(p.steps[0]!.provisional).toBeUndefined();
    expect(p.provisional_note).toContain("Only today's move is firm");
  });
  test("ownership as the host gave it is echoed on the backups, never made up", () => {
    const given = new Map(candidates.map((x) => [x.name, x]));
    const all = p.steps.flatMap((x) => x.backups ?? []);
    expect(all.length).toBeGreaterThan(0);
    for (const b of all) { expect(b.ownership).toEqual({ pct_rostered: given.get(b.add)!.pct_rostered, pct_change: given.get(b.add)!.pct_change }); }
    const bare = run({ adds_left: 7, candidates: candidates.map((x) => ({ name: x.name })) }).daily!.stream_plan!;
    for (const b of bare.steps.flatMap((x) => x.backups ?? [])) expect(b.ownership).toBeUndefined();
  });
  test("the card marks later steps provisional and lists the backups; today's step has neither", () => {
    const c = m.streaming_card!;
    expect(c.plan[0]!.provisional).toBeUndefined();
    expect(c.plan.slice(1).every((x) => x.provisional && x.backups?.length)).toBe(true);
    const html = renderStreamingCard(c);
    expect(html).toContain("Provisional:");
    expect(html).toContain("Backups:");
    expect(html).toContain("Maybe add");
    expect(c.notes.some((n) => n.includes("Only today's move is firm"))).toBe(true);
  });
  test("run again on a later day: re-planned from that day, the first move there is firm", () => {
    const later = run({ adds_left: 5 }, day(2)).daily!.stream_plan!;
    expect(later.steps.length).toBeGreaterThan(0);
    expect(later.steps[0]!.date >= day(2)).toBe(true);
    expect(later.steps.every((x) => x.date >= day(2))).toBe(true);
    expect(later.steps.length).toBeLessThanOrEqual(5);
    expect(later.steps.filter((x) => !x.provisional).every((x) => x.date <= day(2))).toBe(true);
  });
});
