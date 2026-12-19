import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";

/**
 * The multi-day streaming plan (issue #44). A schedule built so that streaming pays: MIA plays the first three days of each week,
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

describe("stream_plan: step by step within the adds left", () => {
  const m = run({ adds_left: 3 });
  const s = m.daily!.streaming!, p = m.daily!.stream_plan!;

  test("the single best add is in the plan on its best day; a streamer before it uses the dropped player's days without a game kept", () => {
    expect(p.steps.length).toBeGreaterThan(1);
    // Issue #57: the best single add (Wembanyama, first game Thu) is made by Thu and Castle keeps his three games; the plan puts
    // a streamer in his spot before that only because it beats those games.
    const at = p.steps.findIndex((x) => x.add === s.moves[0]!.add);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(p.steps[at]!.date).toBe(s.moves[0]!.timing.by);
    expect(p.steps[0]!.drop).toBe(s.moves[0]!.drop);
    expect(p.steps[0]!.date >= s.add_date).toBe(true);
    if (at === 0) expect(p.steps[0]!.week_win_pct).toBe(s.moves[0]!.week_win_pct);
  });
  test("the three week win chances: no moves, the single best add, the plan", () => {
    expect(p.no_moves_week_win_pct).toBe(s.baseline_week_win_pct);
    expect(p.single_add_week_win_pct).toBe(s.moves[0]!.week_win_pct);
    expect(p.plan_week_win_pct).toBe(p.steps[p.steps.length - 1]!.week_win_pct);
    expect(p.plan_week_win_pct).toBeGreaterThanOrEqual(p.single_add_week_win_pct);
    expect(p.gain_over_single_points).toBeGreaterThan(0);
    expect(p.adds_used).toBe(p.steps.length);
    expect(p.adds_effective).toBe("same_day");
  });
  test("every step raises the week win chance; later steps drop only the streamer the plan added", () => {
    for (const x of p.steps) expect(x.delta_points).toBeGreaterThan(0);
    for (let i = 1; i < p.steps.length; i++) {
      expect(p.steps[i]!.drop).toBe(p.steps[i - 1]!.add);
      expect(p.steps[i]!.date > p.steps[i - 1]!.date).toBe(true);
    }
    const core = new Set(roster.map((r) => r.name));
    for (const x of p.steps.slice(1)) expect(core.has(x.drop!)).toBe(false);
    // Nobody is added twice (a dropped player goes to waivers).
    expect(new Set(p.steps.map((x) => x.add)).size).toBe(p.steps.length);
  });
  test("each streamer's days end where the next one's begin; same-day adds play the day they are made", () => {
    for (let i = 0; i < p.steps.length; i++) {
      const x = p.steps[i]!, next = p.steps[i + 1];
      for (const d of x.days_played) { expect(d >= x.date).toBe(true); if (next) expect(d < next.date).toBe(true); }
    }
  });
  test("the timeline: every day of the week, the holder of the spot, each add on its day", () => {
    expect(p.timeline.map((x) => x.date)).toEqual(Array.from({ length: 7 }, (_, i) => day(i)));
    expect(p.timeline.filter((x) => x.add).map((x) => [x.date, x.add])).toEqual(p.steps.map((x) => [x.date, x.add]));
    for (const x of p.timeline) {
      const held = [...p.steps].reverse().find((y) => y.date <= x.date)!;
      expect(x.holder).toBe(held.add);
      if (x.state === "counted" || x.state === "not_counted") expect(held.days_played).toContain(x.date);
    }
  });
  test("the single-add ranking is unchanged by the plan", () => {
    const again = run({ adds_left: 1 }).daily!.streaming!;
    expect(again.moves).toEqual(s.moves.map((x) => ({ ...x })));
  });
});

describe("stream_plan: the adds limit", () => {
  test("never more steps than adds left", () => {
    for (const n of [1, 2]) {
      const p = run({ adds_left: n }).daily!.stream_plan!;
      expect(p.adds_used).toBeLessThanOrEqual(n);
      expect(p.steps.length).toBe(p.adds_used);
    }
    const one = run({ adds_left: 1 }).daily!.stream_plan!;
    expect(one.steps.length).toBe(1);
    expect(one.plan_week_win_pct).toBe(one.single_add_week_win_pct);
    expect(one.gain_over_single_points).toBe(0);
  });
  test("no adds left: no plan, the no-moves number throughout", () => {
    const p = run({ adds_left: 0 }).daily!.stream_plan!;
    expect(p.steps).toEqual([]);
    expect(p.adds_used).toBe(0);
    expect(p.timeline).toEqual([]);
    expect(p.plan_week_win_pct).toBe(p.no_moves_week_win_pct);
  });
});

describe("stream_plan: a plan that stops because no step helps", () => {
  test("with only weak swaps left, the plan ends after the first add although adds are left", () => {
    // The best PHX free agent (games on each of the last four days) and two of the weakest players in the file: any swap gives
    // up some of his games for a weaker player's.
    const phx = fa.find((i) => teamOf(i) === "PHX")!;
    const weak = rank.slice(-40).filter((i) => ["MIA", "LAL", "DEN"].includes(teamOf(i))).slice(-2);
    const m = run({ candidates: [{ name: nm(phx) }, ...weak.map((i) => ({ name: nm(i) }))], adds_left: 3 });
    const p = m.daily!.stream_plan!;
    expect(p.steps.length).toBe(1);
    expect(p.adds_used).toBe(1);
    expect(p.plan_week_win_pct).toBe(p.single_add_week_win_pct);
  });
  test("no add raises the week win chance: no steps", () => {
    // The weakest players on MIA, who play only when the weakest roster player (Castle, MIA) plays: no move gains a game.
    const weak = rank.slice(-60).filter((i) => teamOf(i) === "MIA").slice(-3).map((i) => ({ name: nm(i) }));
    const m = run({ candidates: weak, adds_left: 3 });
    const s = m.daily!.streaming!, p = m.daily!.stream_plan!;
    expect(s.moves.some((x) => x.delta_points > 0)).toBe(false);
    {
      expect(p.steps).toEqual([]);
      // Issue #253: the card says why no move helps, with the days an add can play.
      expect(s.no_move!.reason).toBe("no_gain");
      expect(m.streaming_card!.none).toBe(s.no_move!.text);
      expect(m.streaming_card!.none).toContain("none raises your week win chance");
    }
  });
});

describe("stream_plan: next-day adds", () => {
  const m = run({ adds_left: 3 }, {}, { adds_effective: "next_day" });
  const p = m.daily!.stream_plan!;
  test("each added player plays from the day after the move; the player dropped keeps the day of the move", () => {
    expect(p.adds_effective).toBe("next_day");
    expect(p.steps.length).toBeGreaterThan(0);
    for (const x of p.steps) for (const d of x.days_played) expect(d > x.date).toBe(true);
    // The first day the spot is still held by the player step one drops.
    expect(p.timeline[0]!.holder).toBe(p.steps[0]!.drop);
    expect(p.timeline[0]!.add).toBe(p.steps[0]!.add);
    expect(p.timeline[1]!.holder).toBe(p.steps[0]!.add);
  });
  test("the request setting overrides the league card", () => {
    const o = run({ adds_left: 3, adds_effective: "same_day" }, {}, { adds_effective: "next_day" }).daily!.stream_plan!;
    expect(o.adds_effective).toBe("same_day");
  });
  test("the single-add ranking uses next-day adds too", () => {
    const s = m.daily!.streaming!;
    for (const x of s.moves) for (const d of x.days_played) expect(d > s.add_date).toBe(true);
  });
});

describe("stream_plan: a two-week matchup period", () => {
  const m = run({ adds_left: 4 }, { period_end: day(13) });
  const p = m.daily!.stream_plan!;
  test("the plan and its timeline cover all 14 days", () => {
    expect(m.daily!.days.length).toBe(14);
    expect(p.timeline.length).toBe(14);
    expect(p.timeline[13]!.date).toBe(day(13));
    expect(p.steps.length).toBeGreaterThan(1);
    expect(p.steps.length).toBeLessThanOrEqual(4);
    expect(p.steps.some((x) => x.date >= day(7))).toBe(true);
  });
  test("the card shows the 14 days in two rows of seven", () => {
    const c = m.streaming_card!;
    expect(c.timeline!.length).toBe(14);
    const html = renderStreamingCard(c);
    expect(html.match(/class="fa-tl"/g)!.length).toBe(2);
  });
});

describe("the streaming card with a plan", () => {
  const m = run({ adds_left: 3 });
  const p = m.daily!.stream_plan!, c = m.streaming_card!;
  test("headline: no moves → the plan; the three chances; the steps in order; adds used of adds left", () => {
    expect(c.headline).toEqual({ label: "week win chance with daily lineups", before: p.no_moves_week_win_pct, after: p.plan_week_win_pct, delta_points: p.delta_points });
    expect(c.chances).toEqual({ no_moves: p.no_moves_week_win_pct, single_add: p.single_add_week_win_pct, plan: p.plan_week_win_pct });
    expect(c.plan.map(({ add, drop, date, games, game_days }) => ({ add, drop, date, games, game_days }))).toEqual(p.steps.map((x) => ({ add: x.add, drop: x.drop, date: x.date, games: x.days_played.length, game_days: x.days_played })));
    expect(c.adds).toEqual({ used: p.adds_used, left: 3 });
    expect(c.timeline).toEqual(p.timeline);
  });
  test("render: the timeline, each add marked, the three chances, no footer or method notes", () => {
    const html = renderStreamingCard(c);
    expect(html).toContain("The streaming spot, day by day");
    expect(html.match(/fa-tmove" title/g)!.length).toBe(p.steps.length);
    expect(html).toContain(`No moves <b>${p.no_moves_week_win_pct}%</b>`);
    expect(html).toContain(`Best single add <b>${p.single_add_week_win_pct}%</b>`);
    expect(html).toContain(`The plan <b>${p.plan_week_win_pct}%</b>`);
    expect(html).toContain(`uses ${p.adds_used} of 3 adds left`);
    const body = html.replace(/<style>.*?<\/style>/s, "").toLowerCase();
    for (const w of ["simulat", "snapshot", "generated", "seed", "source", "measured", "fantasy value", "greedy", "step by step"]) expect(body).not.toContain(w);
    expect(html).not.toMatch(/gradient|box-shadow|font-weight:(?!400|500)\d/);
  });
});

describe("game counts read singular for one game", () => {
  test("a step or an alternative with one game says \"1 game\"", () => {
    const c = run({ adds_left: 3 }).streaming_card!;
    const one = { ...c, plan: [{ ...c.plan[0]!, games: 1, game_days: [c.plan[0]!.date!] }, ...c.plan.slice(1)], alternatives: [{ add: "X", drop: null, delta_points: 1, games: 1 }] };
    const html = renderStreamingCard(one);
    expect(html).toContain("<b>1</b> <small>game ");
    expect(html).toContain(">1 game<");
    expect(html).not.toMatch(/\b1 games|<b>1<\/b> <small>games/);
  });
});
