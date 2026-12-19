import { describe, expect, test } from "bun:test";
import fx from "./fixtures/issue46-live.json";
import { analyzeLeague, type MatchupOutput, type Snapshot } from "../src";
import { CONSISTENCY_POINTS } from "../src/daily";

/**
 * Issue #46: the week win chance with daily lineups vs the weekly model, on a live two-week matchup (2026-11-30 to 12-13, the
 * NBA Cup period), names anonymised. Same rosters, same live score, as of 2026-12-04. The issue's table:
 *
 *   | Roster                                   | Weekly | Daily |
 *   | No move                                  | 39%    | 32%   |
 *   | Swap a streamer in (a center, +1 game)   | 45%    | 48%   |
 *   | Swap in a guard (+1 game)                | 42%    | 45%   |
 *
 * The daily numbers are right: with both sides fielded day by day nearly every rostered player counts in this period (few games),
 * and the opponent's bench adds more than yours. The bug was elsewhere: the daily model ignored `so_far.games_left` and counted
 * games already in the live score a second time (the as-of-Dec-3 run).
 *
 * Issue #45 changed the numbers: players are now valued on current form, and the streamer swapped in is the 12.9-minute
 * backup who was valued as a 28-minute starter (Vucevic in the issue). He no longer enters the weekly lineup, so the weekly
 * number no longer moves with that swap; the daily model still credits him on the days your starters are off.
 *
 * Issue #59 changed them again: player values use made / attempted for FG% and FT%. The file's ft_pct had him at 21% (mean of
 * per-game percentages, games without a free throw counted as 0) against 89% made / attempted, so with his real FT% he enters
 * the recommended weekly lineup in place of a guard (AST 48% -> 24%): weekly 28 -> 18. In the guard swap the new guard
 * (86% / 100% made / attempted, 25% / 22% in the file) takes a lineup spot: 28 -> 32. The daily numbers move by a point.
 */
const snapshot = fx.snapshot as unknown as Snapshot;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (k: keyof typeof fx.requests, change?: (r: any) => void, oldRule = true) => {
  const r = JSON.parse(JSON.stringify(fx.requests[k]));
  r.schedule_days = fx.schedule_days;
  // The table was taken with the rule of the time: OUT with no return date back on the calendar Monday (Dec 7). Issue #56 made
  // it "out for this matchup" in a two-week period; the date is pinned here so these tests keep checking the consistency.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (oldRule) for (const x of [...r.roster, ...(r.matchup.opponent ?? [])] as any[]) if (x.injury === "OUT" && !x.return_date) x.return_date = "2026-12-07";
  change?.(r);
  return (analyzeLeague(r, snapshot) as { matchup: MatchupOutput }).matchup;
};

describe("issue #46: the table, reproduced", () => {
  const rows = (["no_move", "streamer_swap", "guard_swap"] as const).map((k) => run(k));
  test("weekly and daily week win chances", () => {
    // On the three-season values of the issue: weekly 39 / 45 / 42, daily 32 / 48 / 45. On current form (#45):
    // 29 before issue #56: an injured player's games left were his share of the team's (2.88 for Player 143), now his real ones (2.4).
    // With made / attempted FG% and FT% (#59; before it, 28 / 28 / 28 and 21 / 27 / 33):
    // Issue #87: in a daily-lock league the weekly model fields each day too, so it gives the daily number (before: 28 / 18 / 32
    // weekly, 21 / 28 / 32 daily; the daily numbers moved by the banked shooting split, now on the players fielded day by day).
    // Issue #96: two rostered players who missed 2025-26 are now valued with 2024-25 as the prior (guard swap 34 -> 35).
    // Issue #211: last season fades on the fixed schedule (volume stats fully this season's at 15 games), so these players, about
    // 18 games in, are valued on this season: 22 / 29 / 35 before.
    // ADR 0008 (ANA-223/224): the fade is gone; each player is a weighted average of season, last 30/14 days (weight 1), last 7
    // days and two seasons ago (0.5), and last season (1): 16 / 17 / 26 before.
    expect(rows.map((m) => m.week_win_pct)).toEqual([23, 32, 35]);
    expect(rows.map((m) => m.daily!.baseline_week_win_pct)).toEqual([23, 32, 35]);
  });
  test("the daily-vs-weekly gap is explained by the bench games: held to the weekly lineups, the daily simulation gives the weekly number", () => {
    for (const m of rows) {
      const c = m.daily!.compare_with_weekly;
      expect(Math.abs(c.weekly_lineups_week_win_pct - c.weekly_week_win_pct)).toBeLessThanOrEqual(CONSISTENCY_POINTS);
      expect(c.consistent).toBe(true);
      // The steps add up: weekly + (same lineups) + your bench + his bench = daily, within rounding.
      const sum = c.weekly_week_win_pct + c.gap_points.weekly_lineups + c.gap_points.your_bench + c.gap_points.opponent_bench!;
      expect(Math.abs(sum - c.daily_week_win_pct)).toBeLessThanOrEqual(1.5);
    }
  });
  test("no move: both benches are already in the weekly number (issue #87; before it, from the bench +7 you, +8 opponent)", () => {
    const c = rows[0]!.daily!.compare_with_weekly;
    expect(c.your_games.from_bench).toBe(0);
    expect(c.opponent_games!.from_bench).toBe(0);
    expect(c.weekly_week_win_pct).toBe(c.daily_week_win_pct);
  });
  test("a swap moves the daily number by what it does to the categories, from the same simulated weeks", () => {
    const [a, b] = [rows[0]!.daily!, rows[1]!.daily!];
    // Issue #96 moved 3PM's gain from +3 to +2 points (AST +8 leads); two or more categories still move by 2 points or more.
    const moved = Object.keys(a.categories_pct!).filter((k) => b.categories_pct![k]! - a.categories_pct![k]! >= 2);
    expect(moved.length).toBeGreaterThanOrEqual(2);
    expect(b.baseline_week_win_pct - a.baseline_week_win_pct).toBeGreaterThan(0); // +5 before issue #211's fade, +1 with it, +9 on ADR 0008
  });
});

describe("issue #46: one simulation behind the headline, the category rows and the final score", () => {
  const d = run("no_move").daily!;
  test("per-category win and tie chances", () => {
    expect(Object.keys(d.categories_pct!).sort()).toEqual(["3PM", "AST", "BLK", "FG%", "FT%", "PTS", "REB", "STL", "TO"]);
    expect(Object.keys(d.categories_tie_pct!).sort()).toEqual(Object.keys(d.categories_pct!).sort());
    for (const k of Object.keys(d.categories_pct!)) expect(d.categories_pct![k]! + d.categories_tie_pct![k]!).toBeLessThanOrEqual(100);
  });
  test("the categories won on average match the final-score distribution (same weeks)", () => {
    const fromCats = Object.values(d.categories_pct!).reduce((s, x) => s + x, 0) / 100;
    const fromDist = d.likely_final.categories!.distribution_pct.reduce((s, x, k) => s + x * k, 0) / 100;
    expect(Math.abs(fromCats - fromDist)).toBeLessThan(0.15);
  });
  test("the matchup card's category rows are the daily ones", () => {
    const m = run("no_move");
    expect(m.card.categories!.map((x) => [x.name, x.win_pct])).toEqual(m.card.categories!.map((x) => [x.name, d.categories_pct![x.name]!]));
  });
  test("a league with a whole-number category reports its ties", () => {
    const m = run("no_move", (r) => { r.league.categories = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "TO", "FG%", "FT%", "DD"]; });
    expect(m.daily!.categories_tie_pct!.DD!).toBeGreaterThan(0);
  });
});

describe("issue #46: games already in the live score are not counted again", () => {
  // As of Dec 3, with the live score taken after the early Dec 3 games: MIA, WAS, CHI and CLE have played (their games_left
  // leaves the Dec 3 game out), POR and UTA have not.
  const m = run("dec3");
  const d = m.daily!;
  test("the daily model uses so_far.games_left, like the weekly model", () => {
    expect(d.inputs.games_left.source).toBe("so_far.games_left");
    const played = new Set(["MIA", "WAS", "CHI", "CLE"]);
    const teamOf = new Map(m.rosters.you.map((r) => [r.name, r.team]));
    const i = d.lineup_grid.dates.indexOf("2026-12-03");
    for (const p of d.lineup_grid.players) if (played.has(teamOf.get(p.name)!)) expect(p.cells[i]!.state).toBe("no_game");
  });
  test("consistent with the weekly number (before the fix: 26% held to the weekly lineups vs 32% weekly, headline 24%)", () => {
    const c = d.compare_with_weekly;
    expect(c.weekly_week_win_pct).toBe(20);   // 13 before ADR 0008 (weighted per-game value); 19 before issue #211 (fixed fade from last season); 32 on the three-season values, before #45; 22 before #56 (games left of injured players); 21 before #87 (each day fielded)
    expect(c.consistent).toBe(true);
    expect(d.baseline_week_win_pct).toBe(20); // 13 before ADR 0008; 19 before issue #211, 28 before #45, 18 before #87
  });
  test("the inputs echo says what differs from the Dec 4 run: the day, the games left, the live score", () => {
    const e = run("no_move").daily!.inputs;
    expect([d.inputs.as_of, e.as_of]).toEqual(["2026-12-03", "2026-12-04"]);
    expect([d.inputs.games_left.you, e.games_left.you]).toEqual([35.8, 34.8]);
    expect([d.inputs.games_left.opponent, e.games_left.opponent]).toEqual([35, 34]);
    expect(d.inputs.live_score).toEqual(e.live_score!);
    expect(e.live_score!.you.pts).toBe(246);
  });
});

describe("issue #46: streaming moves and plan steps carry their category changes", () => {
  const d = run("stream").daily!;
  test("every move: categories_delta_points from the daily simulation, against the no-move baseline", () => {
    expect(d.streaming!.moves.length).toBeGreaterThan(0);
    for (const x of d.streaming!.moves) {
      expect(Object.keys(x.categories_delta_points!).length).toBe(9);
      // A move that raises the week win chance raises at least one category.
      if (x.delta_points > 0) expect(Math.max(...Object.values(x.categories_delta_points!))).toBeGreaterThan(0);
    }
  });
  test("every plan step: the change from the step before", () => {
    const p = d.stream_plan!;
    expect(p.steps.length).toBeGreaterThan(0);
    // When the single best add is the plan's first step, its change is the move's (issue #57: a streamer may come before it).
    if (p.steps[0]!.add === d.streaming!.moves[0]!.add) expect(p.steps[0]!.categories_delta_points).toEqual(d.streaming!.moves[0]!.categories_delta_points!);
    for (const s of p.steps) expect(Object.keys(s.categories_delta_points!).length).toBe(9);
  });
  test("points leagues: the change in expected points instead", () => {
    const m = run("stream", (r) => {
      r.league.scoring = { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 };
      r.matchup.so_far.you.points = 600; r.matchup.so_far.opponent.points = 700;
      r.matchup.daily.stream.candidates = r.matchup.daily.stream.candidates.slice(0, 3);
    });
    for (const x of m.daily!.streaming!.moves) { expect(typeof x.expected_points_delta).toBe("number"); expect(x.categories_delta_points).toBeUndefined(); }
  });
});

describe("issue #56: the same live matchup with OUT and no return date counted out for the whole period", () => {
  const pinned = run("no_move").daily!, now = run("no_move", undefined, false);
  test("Player 143 (OUT, no date) is out through Dec 13: his three games Dec 7-13 are no longer counted", () => {
    const row = now.rosters.you.find((x) => x.name === "Player 143")!;
    expect(row.games_left).toBe(0);
    expect(row.note).toBe("OUT, no return date: counted out for this matchup (through Dec 13)");
    // The issue: the engine showed 34 games left and Yahoo 31; the difference was his games after Dec 7.
    expect(pinned.inputs.games_left.you - now.daily!.inputs.games_left.you).toBeGreaterThan(2);
  });
  test("assists, the swing category, drop with him out (the issue: 22% to 4%)", () => {
    expect(now.daily!.categories_pct!.AST!).toBeLessThan(pinned.categories_pct!.AST! - 20);
  });
});
