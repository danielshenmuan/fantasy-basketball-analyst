import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { costsMoreThanItGains } from "../src/dropguard";

/**
 * Issue #85: a streaming plan step that drops a player the plan added earlier carries that drop's rest-of-season cost, and is
 * left out when the cost over the rest of the season is more than the step gains this matchup. Same schedule shape as
 * stream-plan.test.ts (MIA plays the first three days of each week, PHX the last four), run for 2 weeks (one week after this
 * matchup) or 20 (19 after).
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const schedule = (weeks: number) => {
  const days: Record<string, string[]> = {};
  for (let i = 0; i < 7 * weeks; i++) {
    const k = i % 7;
    days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
  }
  return days;
};
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot = (weeks: number): Snapshot => ({
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days: schedule(weeks) },
});
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
// Strong MIA free agents (three games early in the week) and weaker PHX ones (four games late).
const strongMia = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i) && teamOf(i) === "MIA").slice(0, 3);
const weakerPhx = rank.slice(53, 120).filter((i) => teamOf(i) === "PHX").slice(0, 3);
const candidates = [...strongMia, ...weakerPhx].map((i) => ({ name: nm(i) }));
const run = (weeks: number) =>
  analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily" }, roster, as_of: day(0), team_name: "Downtown Splash", matchup: { week_start: day(0), weeks: 800, lineup_slots: 10, opponent, week_label: "Week 6", daily: { stream: { candidates, adds_left: 3 } } } }, snapshot(weeks)).matchup!;

describe("issue #85: a plan step that drops an earlier add", () => {
  const short = run(2), p = short.daily!.stream_plan!;
  const last = p.steps[p.steps.length - 1]!;
  test("one week after the matchup: the last step drops the first step's add and carries that drop's cost", () => {
    expect(p.steps.length).toBe(2);
    expect(last.drop).toBe(p.steps[0]!.add);
    expect(last.drop_cost!.week_win_points).toBeLessThan(0);
    expect(last.drop_cost!.text).toMatch(/^−\d+% win chance\/wk rest of season$/);
    // Cheap enough over one week, too dear over nineteen.
    expect(costsMoreThanItGains(last.drop_cost, last.delta_points, 1)).toBe(false);
    expect(costsMoreThanItGains(last.drop_cost, last.delta_points, 19)).toBe(true);
  });
  test("the card shows the cost tag on that step, as on the first", () => {
    const html = renderStreamingCard(short.streaming_card!);
    expect(short.streaming_card!.plan[1]!.drop_cost).toBe(last.drop_cost!.text);
    expect(html).toContain(last.drop_cost!.text);
  });
  test("nineteen weeks after the matchup: that step is skipped; every step that drops an earlier add passes the season check", () => {
    const q = run(20).daily!.stream_plan!;
    expect(q.steps.some((x) => x.drop === p.steps[0]!.add)).toBe(false);
    for (const x of q.steps.slice(1)) {
      expect(x.drop_cost).toBeDefined();
      expect(costsMoreThanItGains(x.drop_cost, x.delta_points, 19)).toBe(false);
    }
  });
});
