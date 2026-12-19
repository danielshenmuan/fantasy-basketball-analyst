import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, buildWaiverCard, renderWaiverCard, type PlayerSeason, type Snapshot } from "../src";
import type { AnyAnalyzeOutput } from "../src/analyzeAny";
import { addDays } from "../src/availability";
import { liveMoveScore } from "../src/livewaiver";
import { snapshot, mine, other, free, ref, day, EARLY, LATE } from "./daily-moves.fixture";

/**
 * Issue #222 follow-up: on the hosted connector the live waiver ran about 2.5 times slower than locally, so its time budget cut
 * the group of adds short. Each move's number for this matchup is now a lighter re-run (only the streaming moves: no category
 * status, no plan, no one-spot-or-two comparison), and it is worked out after the group of adds. A live move with no number for
 * this matchup says why, and the card never shows the weeks-after number under this week's heading.
 */

// The standard nine categories (analyze.ts): early teams play Mon/Wed/Fri, so on Sunday they have no game left.
const league = { teams: 12, roster_spots: 13, format: "h2h_each_category", lineup_lock: "daily" };
const banked = { pts: 300, reb: 120, ast: 70, stl: 18, blk: 12, fg3m: 35, tov: 40, fgm: 110, fga: 230, ftm: 45, fta: 58 };
const games_left = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 1]));
const stdReq = (asOf: string, waiver: object | undefined, daily: object = {}) => ({
  league, roster: mine.map(ref), as_of: asOf,
  ...(waiver ? { waiver: { candidates: free.map(ref), horizon_weeks: 1, weeks: 300, lineup_slots: 10, top: 14, adds_left: 2, ...waiver } } : {}),
  matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), so_far: { you: banked, opponent: banked, games_left }, daily },
});

// An 11-category league (analyzeAny.ts): MIA has no game from Thursday to Sunday this week, and plays every day next week.
const fixture = fx.players as unknown as PlayerSeason[];
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, (a.reb * a.pts) / 400), td_rate: a.ast > 7 ? 0.05 : 0 });
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const d = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 14; i++) days[d(i)] = TEAMS.filter((t) => (t === "MIA" ? i < 3 || i >= 7 : t === "PHX" ? i >= 3 : t === "BOS" || t === "NYK" ? i % 2 === 0 : i % 2 === 1));
const nm = (i: number) => fixture[i]!.name;
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const anySnap: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: teamOf(i), seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) as never }] })),
  schedule: { source: "test", days },
};
const cats = ["Points", "Rebounds", "Offensive rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Double-doubles", "Field goal percentage", "3-point percentage", "A/T"];
const you = { fgm: 190, fga: 400, ftm: 90, fta: 115, fg3m: 60, fg3a: 170, oreb: 30, dreb: 90, ast: 130, stl: 38, blk: 22, turnovers: 70, dd: 4 };
const anyReq = (waiver: object | undefined, daily: object = {}) => ({
  league: { teams: 12, roster_spots: 13, lineup_lock: "daily", categories: cats, format: "h2h_each_category" }, roster: rank.slice(40, 53).map((i) => ({ name: nm(i) })), as_of: d(5),
  ...(waiver ? { waiver: { candidates: rank.slice(0, 30).map((i) => ({ name: nm(i) })), horizon_weeks: 1, weeks: 300, lineup_slots: 10, top: 8, adds_left: 2, ...waiver } } : {}),
  matchup: { week_start: d(0), weeks: 300, lineup_slots: 10, opponent: rank.slice(30, 43).map((i) => ({ name: nm(i) })), so_far: { you, opponent: you, games_left: { PHX: 2, LAL: 1, DEN: 1, BOS: 1, NYK: 1, MIA: 0 } }, daily },
});
const miaPlayers = new Set(rank.slice(0, 30).filter((i) => teamOf(i) === "MIA").map(nm));

const moveKeys = ["add", "drop", "days_played", "counted_days", "full_days", "week_win_pct", "delta_points", "expected_categories", "delta_categories", "categories_pct", "expected_points_delta"] as const;
const pick = (m: Record<string, unknown>) => Object.fromEntries(moveKeys.map((k) => [k, m[k]]));

describe("issue #222: the lighter re-run for one move's number this matchup", () => {
  test("standard categories: same move numbers with and without moves_only; the plan and the category status are skipped", () => {
    const add = free.map(ref)[0]!, drop = mine.map(ref)[12]!.name;
    const stream = { candidates: [add], top: 1, droppable: [drop] };
    const full = analyze(stdReq(day(3), undefined, { stream }) as never, snapshot).matchup!;
    const light = analyze(stdReq(day(3), undefined, { stream: { ...stream, moves_only: true } }) as never, snapshot).matchup!;
    expect(full.daily!.streaming!.moves.length).toBe(1);
    expect(pick(light.daily!.streaming!.moves[0]! as never)).toEqual(pick(full.daily!.streaming!.moves[0]! as never));
    expect(full.category_status).toBeDefined();
    expect(light.category_status).toBeUndefined();
    expect(light.daily!.stream_plan).toBeUndefined();
  }, 120000);
  test("11 categories: same move numbers with and without moves_only; the category status is skipped", () => {
    const add = { name: nm(rank.slice(0, 30).find((i) => teamOf(i) !== "MIA")!) }, drop = nm(rank[52]!);
    const stream = { candidates: [add], top: 1, droppable: [drop] };
    const full = (analyzeLeague(anyReq(undefined, { stream }) as never, anySnap) as AnyAnalyzeOutput).matchup!;
    const light = (analyzeLeague(anyReq(undefined, { stream: { ...stream, moves_only: true } }) as never, anySnap) as AnyAnalyzeOutput).matchup!;
    expect(full.daily!.streaming!.moves.length).toBe(1);
    expect(pick(light.daily!.streaming!.moves[0]! as never)).toEqual(pick(full.daily!.streaming!.moves[0]! as never));
    expect(full.category_status).toBeDefined();
    expect(light.category_status).toBeUndefined();
  }, 120000);
});

describe("issue #222: a live move with no number this matchup says why", () => {
  test("standard categories, Sunday: early-team adds have no game left, are listed last and say so", () => {
    const w = analyze(stdReq(day(6), {}) as never, snapshot).waiver!;
    const none = w.moves.filter((m) => !m.this_matchup);
    expect(none.length).toBeGreaterThan(0);
    for (const m of none) expect(m.this_matchup_none).toBe("no_game_left");
    expect(w.moves.slice(w.moves.length - none.length).every((m) => !m.this_matchup)).toBe(true);
    for (const m of w.moves.filter((x) => x.this_matchup)) expect(m.this_matchup_none).toBeUndefined();
  }, 120000);
  test("11 categories: a MIA add (no game left this week) says so, and its card row shows no number under this week", () => {
    const w = (analyzeLeague(anyReq({}) as never, anySnap) as AnyAnalyzeOutput).waiver!;
    const none = w.moves.filter((m) => !m.this_matchup);
    expect(none.length).toBeGreaterThan(0);
    for (const m of none) {
      expect(miaPlayers.has(m.add)).toBe(true);
      expect(m.this_matchup_none).toBe("no_game_left");
    }
    const card = w.card!;
    expect(card.live).toBe(true);
    for (let i = 0; i < card.rows.length; i++) {
      const r = card.rows[i]!, m = w.moves[i]!;
      if (m.this_matchup) { expect(r.this_week_none).toBeUndefined(); continue; }
      expect(r.this_week_none).toBe("No game left this week");
      expect(r.delta_points).toBe(0);
      // The weeks-after number is on the labelled line only.
      expect(r.later).toBe(Math.round((m.delta_categories ?? 0) * 100) / 100);
    }
    const html = renderWaiverCard(card);
    expect(html).toContain('<span class="fa-wnum">No game left this week</span>');
    expect(html).toContain("Next week: <b");
  }, 120000);
  test("past the time budget: the moves left without a number say so (time limit), and the card says it on the row", () => {
    const w = analyze(stdReq(day(3), { time_budget_ms: 0, top: 4 }) as never, snapshot).waiver!;
    expect(w.moves.length).toBeGreaterThan(0);
    for (const m of w.moves) expect(m.this_matchup_none).toBe("time_limit");
    expect(w.card!.rows.every((r) => r.this_week_none === "This week not worked out (time limit)" && r.delta_points === 0)).toBe(true);
    expect(w.partial!.some((l) => l.startsWith("Time limit: this matchup's number was not worked out for"))).toBe(true);
  }, 120000);
  test("liveMoveScore: the move's number, else no game left, else not scored", () => {
    const mv = { add: "A", drop: "X", days_played: ["2026-11-27"], counted_days: ["2026-11-27"], full_days: [], week_win_pct: 51, delta_points: 1 };
    const daily = (moves: object[], noGames: string[]) => ({ streaming: { moves, schedule_check: { from: "", to: "", checked: 1, with_games: 0, no_games: noGames } } }) as never;
    expect(liveMoveScore(daily([mv], []), "A", "X")).toMatchObject({ games: 1, delta_points: 1 });
    expect(liveMoveScore(daily([], ["B"]), "B", "X")).toBe("no_game_left");
    expect(liveMoveScore(daily([], []), "C", "X")).toBe("not_scored");
    expect(liveMoveScore(undefined, "C", null)).toBe("not_scored");
  });
  test("a synthetic card: a row with no number this week never carries the weeks-after number as its own", () => {
    const tm = { games: 2, days_played: ["d1", "d2"], counted_days: ["d1", "d2"], counted_games: 2, full_days: [], week_win_pct: 52, delta_points: 2 };
    const out = {
      moves: [
        { add: "A", drop: "X", delta_points: 1, drop_only_points: 0, add_effect_points: 1, this_matchup: tm },
        { add: "B", drop: "Y", delta_points: 3.5, drop_only_points: 0, add_effect_points: 3.5, this_matchup_none: "no_game_left" },
      ],
      not_ranked: [], baseline_week_win_pct: 50, this_matchup_baseline: { week_win_pct: 50 },
    };
    const card = buildWaiverCard(out as never, { live: true, periodWeeks: [1, 1], categoryOrder: ["PTS"] } as never);
    expect(card.rows[0]!.delta_points).toBe(2);
    expect(card.rows[1]).toMatchObject({ delta_points: 0, later: 3.5, this_week_none: "No game left this week" });
    const html = renderWaiverCard(card);
    expect(html).not.toContain("+3.5 points of win chance</span></div>");
    expect(html).toContain("Next 2 weeks: <b class=\"fa-up\">+3.5 points of win chance</b>");
  });
});
