import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { moveTiming } from "../src/daily";

/**
 * Issue #57: when to make a streaming move. Same fixture as the multi-day plan (issue #44). A schedule built so that streaming pays: MIA plays the first three days of each week,
 * PHX the last four, the others every other day. Week Mon 2026-11-23 to Sun 11-29; a two-week period runs to Sun 12-06.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 14; i++) {
  const k = i % 7;
  days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const };
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
// Free agents: good players from MIA (first three days) and PHX (last four), and a few others.
const fa = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i));
const candidates = [...fa.filter((i) => teamOf(i) === "MIA").slice(0, 3), ...fa.filter((i) => teamOf(i) === "PHX").slice(0, 3), ...fa.filter((i) => !["MIA", "PHX"].includes(teamOf(i))).slice(0, 3)].map((i) => ({ name: nm(i) }));
const run = (stream: object, matchup: object = {}, lg: object = {}) =>
  analyze({ league: { ...league, ...lg }, roster, as_of: day(0), team_name: "Downtown Splash", matchup: { week_start: day(0), weeks: 800, lineup_slots: 10, opponent, week_label: "Week 6", ...matchup, daily: { stream: { candidates, ...stream } } } }, snapshot).matchup!;

const castle = "Stephon Castle", wemby = "Victor Wembanyama";

describe("issue #57: the dropped player plays today, the added player's first game is in 3 days", () => {
  // Castle (MIA) plays Mon-Wed, Wembanyama (PHX) from Thu: the move made today would throw away Castle's three games.
  const m = run({ adds_left: 1 });
  const s = m.daily!.streaming!, p = m.daily!.stream_plan!;
  const mv = s.moves[0]!;
  test("the move: after Castle's last game, by Wembanyama's first; waiting keeps three games", () => {
    expect([mv.add, mv.drop]).toEqual([wemby, castle]);
    expect(mv.timing).toMatchObject({ by: day(3), after: day(2), today: false, games_kept: 3 });
    expect(mv.timing.text).toBe("No rush: make the move after Wed Nov 25's games, by Thu Nov 26. Waiting keeps 3 games.");
    expect(mv.days_played[0]).toBe(day(3));
  });
  test("the numbers use the best timing: the same move made today is worse by those games", () => {
    expect(mv.timing.if_today!.delta_points).toBeLessThan(0);
    expect(mv.timing.if_today!.week_win_pct).toBeLessThan(mv.week_win_pct);
  });
  test("the plan keeps today's game and moves the add date", () => {
    expect(p.steps.length).toBe(1);
    expect(p.steps[0]!.date).toBe(day(3));
    expect(p.timeline[0]).toMatchObject({ date: day(0), holder: castle, state: "counted" });
    expect(p.timeline.filter((x) => x.add).map((x) => x.date)).toEqual([day(3)]);
  });
  test("the card dates the move by its best day and says when to make it", () => {
    const c = m.streaming_card!;
    expect(c.plan[0]!.date).toBe(day(3));
    expect(c.plan[0]!.timing).toBe(mv.timing.text);
    expect(renderStreamingCard(c)).toContain("No rush: make the move after Wed Nov 25&#39;s games, by Thu Nov 26. Waiting keeps 3 games.");
  });
});

describe("issue #57: the best day is today", () => {
  test("an add whose first counted game is today: \"Make the move today.\"", () => {
    const mia = fa.filter((i) => teamOf(i) === "MIA").slice(0, 3).map((i) => ({ name: nm(i) }));
    const mv = run({ candidates: mia, adds_left: 1, open_spot: true }).daily!.streaming!.moves[0]!;
    expect(mv.days_played[0]).toBe(day(0));
    expect(mv.timing).toEqual({ by: day(0), today: true, games_kept: 0, text: "Make the move today." });
  });
  test("an open spot and a first game later: no rush, no games to keep", () => {
    expect(moveTiming(null, day(3), day(0), day(0), false, day(0))).toEqual({ by: day(3), today: false, games_kept: 0, text: "No rush: make the move any day by Thu Nov 26." });
    // A dropped player whose last game before the add is later than today: "after Tue Nov 24's games".
    const d = { dates: new Map([[day(1), 1]]) };
    expect(moveTiming(d, day(3), day(0), day(0), false, day(0)).text).toBe("No rush: make the move after Tue Nov 24's games, by Thu Nov 26. Waiting keeps 1 game.");
  });
});

describe("issue #57: next-day adds", () => {
  test("the move is made the day before the first game, after the dropped player's game that day", () => {
    const mv = run({ adds_left: 1 }, {}, { adds_effective: "next_day" }).daily!.streaming!.moves[0]!;
    expect([mv.add, mv.drop]).toEqual([wemby, castle]);
    expect(mv.timing).toMatchObject({ by: day(2), after: day(2), today: false, games_kept: 2 });
    expect(mv.timing.text).toBe("No rush: make the move on Wed Nov 25, after that day's games. Waiting keeps 2 games.");
  });
});

describe("issue #57: multi-step plans use the same rule for each step", () => {
  const p = run({ adds_left: 3 }).daily!.stream_plan!;
  test("each step is made on its added player's first game day (same-day adds), the holder before it keeping his games", () => {
    expect(p.steps.length).toBeGreaterThan(1);
    for (const x of p.steps) {
      expect(x.days_played[0]).toBe(x.date);
      expect(x.timing.by).toBe(x.date);
    }
    for (let i = 1; i < p.steps.length; i++) expect(p.steps[i]!.timing.games_kept).toBe(0);
  });
});

describe("issue #57: the day strip before today", () => {
  const asOf = day(2);
  const banked = { pts: 300, reb: 120, ast: 70, stl: 20, blk: 12, fg3m: 35, tov: 40, fgm: 110, fga: 240, ftm: 50, fta: 64 };
  const left = Object.fromEntries(TEAMS.map((t) => [t, Object.entries(days).filter(([d, ts]) => d >= asOf && d <= day(6) && ts.includes(t)).length]));
  const go = (acquired?: object) => analyze({ league, roster, as_of: asOf, matchup: { week_start: day(0), weeks: 400, lineup_slots: 10, opponent, so_far: { you: banked, opponent: banked, games_left: left },
    daily: { from: asOf, stream: { candidates, adds_left: 1, ...(acquired ? { acquired } : {}) } } } }, snapshot).matchup!;
  test("past days are blank (no holder) without the host's transaction date", () => {
    const p = go().daily!.stream_plan!;
    expect(p.timeline.slice(0, 2)).toEqual([{ date: day(0), holder: null, state: "past" }, { date: day(1), holder: null, state: "past" }]);
    const html = renderStreamingCard(go().streaming_card!);
    expect(html).not.toContain(">open<");
  });
  test("with it, the dropped player holds the spot from the day he joined", () => {
    const p = go().daily!.stream_plan!;
    const drop = p.steps[0]!.drop!;
    const q = go([{ name: drop, date: day(1) }]).daily!.stream_plan!;
    expect(q.timeline.slice(0, 2)).toEqual([{ date: day(0), holder: null, state: "past" }, { date: day(1), holder: drop, state: "past" }]);
  });
});
