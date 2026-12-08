import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, buildDailyStreamingCard, buildWaiverStreamingCard, renderStreamingCard, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";
import type { WaiverOutput } from "../src/analyze";
import type { DailyOutput } from "../src/daily";
import * as wf from "./daily-moves.fixture";

/** The streaming card reads `daily.streaming` and `waiver.best_use_of_adds` and recomputes nothing. */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => new Date(Date.UTC(2026, 10, 23 + n)).toISOString().slice(0, 10);
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => [0, 2, 4].includes(i) || (t === "PHX" && i >= 5));
for (let i = 7; i < 14; i++) days[day(i)] = TEAMS.filter(() => [0, 2, 4].includes(i - 7));
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const };
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(24, 37).map((i) => ({ name: nm(i) }));
const candidates = rank.slice(5, 14).map((i) => ({ name: nm(i) }));
const FOOTER = ["simulat", "snapshot", "generated", "seed", "source", "measured", "fantasy value", "gradient", "shadow"];
const dailyRun = (stream: object, extra: object = {}) =>
  analyze({ league, roster, team_name: "Downtown <Splash>", matchup: { weeks: 600, lineup_slots: 10, opponent, week_label: "Week 6", daily: { stream: { candidates, ...stream }, ...extra } } }, snapshot).matchup!;

describe("streaming card from daily.streaming", () => {
  const m = dailyRun({ adds_left: 2 });
  const s = m.daily!.streaming!, c = m.streaming_card!;
  const helping = s.moves.filter((x) => x.delta_points > 0);

  test("headline: week win chance now (the streaming baseline) → with the engine's top streamer, and its change", () => {
    expect(c.kind).toBe("streaming");
    expect(c.source).toBe("daily");
    expect(c.header).toEqual({ team: "Downtown <Splash>", period: "Week 6" });
    expect(helping.length).toBeGreaterThan(0);
    expect(c.headline).toEqual({ label: "week win chance with daily lineups", before: s.baseline_week_win_pct, after: helping[0]!.week_win_pct, delta_points: helping[0]!.delta_points });
    // The new baseline field is the one each delta is measured against.
    for (const x of s.moves) expect(Math.abs(s.baseline_week_win_pct + x.delta_points - x.week_win_pct)).toBeLessThanOrEqual(1);
    expect(s.baseline_week_win_pct).toBe(m.daily!.baseline_week_win_pct);
  });
  test("the plan: the add day, whom to add and drop, the days he plays; adds used vs adds left", () => {
    expect(s.add_date).toBe(m.daily!.days[0]!);
    expect(c.plan.map(({ add, drop, date, games, game_days }) => ({ add, drop, date, games, game_days }))).toEqual([{ add: helping[0]!.add, drop: helping[0]!.drop, date: s.add_date, games: helping[0]!.days_played.length, game_days: helping[0]!.days_played }]);
    expect(c.adds).toEqual({ used: 1, left: 2 });
  });
  test("alternatives: the next streamers the engine ranked, in its order, at most four", () => {
    expect(c.alternatives.map(({ add, drop, delta_points, games }) => ({ add, drop, delta_points, games }))).toEqual(helping.slice(1, 5).map((x) => ({ add: x.add, drop: x.drop, delta_points: x.delta_points, games: x.days_played.length })));
  });
  test("no adds left: says so plainly, no plan", () => {
    const z = dailyRun({ adds_left: 0 }).streaming_card!;
    expect(z.none).toBe("No adds left.");
    expect(z.plan).toEqual([]);
    expect(z.headline.after).toBeUndefined();
    expect(renderStreamingCard(z)).toContain("No adds left.");
  });
  test("a plan that does not help is not shown", () => {
    const d = { ...m.daily!, streaming: { ...s, moves: s.moves.map((x) => ({ ...x, delta_points: -1 })) } } as DailyOutput;
    const z = buildDailyStreamingCard(d, {})!;
    expect(z.none).toBe("No streamer raises your week win chance.");
    expect(z.plan).toEqual([]);
    expect(z.alternatives).toEqual([]);
    expect(z.adds.used).toBe(0);
  });
  test("no card without daily.stream", () => {
    const n = analyze({ league, roster, matchup: { weeks: 300, lineup_slots: 10, daily: {} } }, snapshot).matchup!;
    expect(n.streaming_card).toBeUndefined();
  });
  test("render: escaped, before → after, the add and drop, no footer", () => {
    const html = renderStreamingCard(c);
    expect(html.startsWith('<div class="fa-card"><style>')).toBe(true);
    expect(html).toContain("Downtown &lt;Splash&gt;");
    expect(html).toContain(`${c.headline.before}%</span> → ${c.headline.after}%`);
    expect(html).toContain(`Add ${helping[0]!.add}`);
    expect(html).toContain("uses 1 of 2 adds left");
    const body = html.replace(/<style>.*?<\/style>/s, "").toLowerCase();
    for (const w of FOOTER) expect(body).not.toContain(w);
    expect(html).not.toMatch(/gradient|box-shadow|font-weight:(?!400|500)\d/);
  });
});

describe("streaming card from waiver.best_use_of_adds", () => {
  const run = (waiver: object) => (analyzeLeague({ league: { teams: 14, roster_spots: 13 }, roster: wf.mine.map(wf.ref), team_name: "Glass Cleaners",
    waiver: { weeks: 1000, lineup_slots: 10, candidates: [...wf.free, wf.sweetener].map(wf.ref), top: 8, ...waiver } } as AnalyzeInput, wf.snapshot) as { waiver: WaiverOutput }).waiver;
  const o = run({ adds_left: 2 });
  const b = o.best_use_of_adds!, c = o.streaming_card!;

  test("headline: week win chance as it stands → with the engine's group of adds", () => {
    expect(c.source).toBe("waiver");
    expect(b.moves.length).toBeGreaterThan(0);
    expect(c.headline).toEqual({ label: "week win chance", before: o.baseline_week_win_pct, after: b.week_win_pct, delta_points: b.delta_points });
    expect(c.header.team).toBe("Glass Cleaners");
  });
  test("the plan is the engine's moves in its order, with each add's games; adds used vs left", () => {
    expect(c.plan).toEqual(b.moves.map((x) => ({ add: x.add, drop: x.drop, games: x.add_games, ...(x.drop_cost?.text ? { drop_cost: x.drop_cost.text } : {}) })));
    expect(c.adds).toEqual({ used: b.moves.length, left: 2 });
    // add_games is the same number the ranked moves give for that player.
    for (const x of b.moves) { const r = o.moves.find((y) => y.add === x.add); if (r) expect(x.add_games).toBe(r.add_games!); }
  });
  test("no adds left, and a plan that does not help, say so plainly", () => {
    const z = run({ adds_left: 0 }).streaming_card!;
    expect(z.none).toBe("No adds left.");
    expect(z.plan).toEqual([]);
    const flat = buildWaiverStreamingCard({ ...o, best_use_of_adds: { ...b, delta_points: 0 } }, { periodWeeks: [1] })!;
    expect(flat.none).toBe("No add raises your win chance this week.");
    expect(flat.headline.after).toBeUndefined();
  });
  test("no card without adds_left", () => {
    expect(run({}).streaming_card).toBeUndefined();
  });
  test("a stated punt adds the week win chance with it, from the engine", () => {
    const p = run({ adds_left: 2, punt: ["FT%"] });
    if (p.best_use_of_adds!.punt_fit) expect(p.streaming_card!.punt).toEqual({ punted: ["FT%"], after: p.best_use_of_adds!.punt_fit.week_win_pct, delta_points: p.best_use_of_adds!.punt_fit.delta_points });
  });
});
