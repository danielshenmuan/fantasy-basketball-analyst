import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";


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

/**
 * Issue #221: a timed multi-add plan models each step on the roster the step before left: a later step drops the streamer added
 * before, who then counts only until that day, and the new streamer counts from it. Fixture as issues #160-162 (open slots Tue,
 * Thu, Sat). The engine already built plans this way (spans in streamPlan); these tests hold it.
 */
describe("issue #221: a later step re-drops the earlier streamer", () => {
  const p = run({ adds_left: 2 }).daily!.stream_plan!;
  test("two adds left: two steps, the second drops the first streamer", () => {
    expect(p.steps.length).toBe(2);
    expect(p.steps[1]!.drop).toBe(p.steps[0]!.add);
    expect(p.steps[0]!.drop).not.toBe(p.steps[1]!.add);
  });
  test("each streamer's days stop where the next step starts", () => {
    const [a, b] = p.steps;
    expect(a!.days_played.every((d) => d < b!.date)).toBe(true);
    expect(b!.days_played.every((d) => d >= b!.date)).toBe(true);
  });
  test("the timeline holds A until B's day and B from then; nobody holds the spot twice", () => {
    const [a, b] = p.steps;
    for (const t of p.timeline) {
      if (t.date >= b!.date) expect(t.holder).toBe(b!.add);
      else if (t.date >= a!.date) expect(t.holder).toBe(a!.add);
    }
  });
  test("the plan's counted games count each streamer only on his own days", () => {
    const [a, b] = p.steps;
    const g = p.games!;
    for (const x of g.by_day) {
      const t = p.timeline.find((y) => y.date === x.date)!;
      // An extra counted game only on a day the holder plays and takes an open slot.
      if (x.plan > x.no_moves) expect([a!.add, b!.add]).toContain(t.holder);
    }
    // A plays none of B's days for you, and B none of A's.
    expect(a!.days_played.filter((d) => b!.days_played.includes(d))).toEqual([]);
  });
});
