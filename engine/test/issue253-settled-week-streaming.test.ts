import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, type DailyOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { buildDailyStreamingCard } from "../src/card-streaming";

/**
 * ANA-253 follow-up: "No streamer raises your win chance" showed while adds were left. In a week that is already settled, every
 * move leaves the week win chance where it is (0% here), so no move "helped" and the card had no pickup. With adds left the
 * card now still names the best pickup, ranked by what it does to the single categories, and says why.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["A1", "A2", "A3", "T5", "T6"];
const sched: Record<string, number[]> = { A1: [0, 2, 4], A2: [0, 2, 4], A3: [0, 2, 4], T5: [1, 5, 6], T6: [1, 5, 6] };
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
const pick = (team: string, from: number, n: number) => rank.filter((i) => teamOf(i) === team).slice(from, from + n).map((i) => ({ name: fixture[i]!.name }));
const roster = [...pick("A1", 5, 5), ...pick("A2", 5, 4), ...pick("A3", 5, 4)];
const opponent = [...pick("A1", 20, 5), ...pick("A2", 20, 4), ...pick("A3", 20, 4)];
const candidates = [...pick("T5", 3, 2), ...pick("T6", 3, 2)];
// Friday: the opponent leads every category but threes by far, so a week won on categories is out of reach; threes are close.
const soFar = {
  you: { pts: 300, reb: 100, ast: 60, stl: 15, blk: 8, fg3m: 40, tov: 90, fgm: 110, fga: 300, ftm: 40, fta: 60 },
  opponent: { pts: 900, reb: 400, ast: 250, stl: 60, blk: 40, fg3m: 42, tov: 10, fgm: 330, fga: 600, ftm: 200, fta: 210 },
  games_left: { A1: 0, A2: 0, A3: 0, T5: 2, T6: 2 },
};
const run = (format: string, adds_left: number) =>
  analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily", format, adds_effective: "same_day" }, roster, as_of: day(4),
    matchup: { week_start: day(0), weeks: 2000, lineup_slots: 10, opponent, so_far: soFar, daily: { stream: { top: 5, candidates, adds_left } } } } as never, snapshot).matchup!;

describe("ANA-253 follow-up: a settled week still names a pickup while adds are left", () => {
  test("one-win league, week win chance 0%: the card plans the best pickup and says why", () => {
    const m = run("h2h_one_win", 2);
    const s = m.daily!.streaming!;
    expect(s.baseline_week_win_pct).toBe(0);
    expect(s.moves.length).toBeGreaterThan(0);
    expect(s.moves.every((x) => x.delta_points === 0)).toBe(true);
    const card = m.streaming_card!;
    expect(card.plan.length).toBeGreaterThan(0);
    expect(card.none).toBeUndefined();
    expect(card.notes.some((n) => n.startsWith("None of these changes your week win chance (0% now)"))).toBe(true);
    expect(s.no_move).toBeUndefined();
  }, 120000);

  test("with no adds left the card still says so, and names no pickup", () => {
    const card = run("h2h_one_win", 0).streaming_card!;
    expect(card.plan).toEqual([]);
    expect(card.none).toContain("No adds left");
  }, 120000);
});

describe("ANA-253 follow-up: the card's rule, on a hand-built engine result", () => {
  const move = (add: string, delta_points: number, cats: Record<string, number>) => ({
    add, drop: "Bench Guy", days_played: [day(5)], counted_days: [day(5)], full_days: [], week_win_pct: 0, delta_points, addable: true,
    categories_delta_points: cats, categories_pct: Object.fromEntries(Object.keys(cats).map((k) => [k, [10, 10 + cats[k]!]])),
    timing: { by: day(5), today: false, games_kept: 0, text: "Do by Sat" },
  });
  const out = (moves: unknown[], adds_left = 2) => ({ label: "week win chance with daily lineups", streaming: { adds_left, add_date: day(4), baseline_week_win_pct: 0, moves } }) as unknown as DailyOutput;
  test("a move that leaves the win chance flat but raises a category is the pick", () => {
    const c = buildDailyStreamingCard(out([move("Gainer", 0, { "3PM": 6, FG: -1 }), move("Flat", 0, { "3PM": 0 })]), {})!;
    expect(c.plan.map((x) => x.add)).toEqual(["Gainer"]);
    expect(c.none).toBeUndefined();
  });
  test("a move that lowers the categories, or only leaves them flat, is still no pick", () => {
    const c = buildDailyStreamingCard(out([move("Worse", 0, { "3PM": -2 }), move("Flat", 0, { "3PM": 0 })]), {})!;
    expect(c.plan).toEqual([]);
    expect(c.none).toBeDefined();
  });
  test("a move that raises the win chance needs no extra line", () => {
    const c = buildDailyStreamingCard(out([move("Up", 1.5, { "3PM": 6 })]), {})!;
    expect(c.plan.map((x) => x.add)).toEqual(["Up"]);
    expect(c.notes.some((n) => n.startsWith("None of these"))).toBe(false);
  });
});
