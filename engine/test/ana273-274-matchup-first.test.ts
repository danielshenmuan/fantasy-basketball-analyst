import { describe, expect, test } from "bun:test";
import { analyze, renderWaiverCard } from "../src";
import { buildForecast, priorityOf, reforecast, tradeOffs, waiverPlanOf } from "../src/forecast";
import { liveDropAlternatives } from "../src/analyze";
import { thisMatchupOf } from "../src/livewaiver";
import { sortOrder } from "../src/yahoo/waiver-run";
import type { CategoryStatus } from "../src/catstatus";
import { snapshot, mine, other, free, ref, day, EARLY, LATE } from "./daily-moves.fixture";

/**
 * ANA-273 (Daniel's waiver flow, Dec 21): forecast each category of this matchup, target the close ones, rank pickups by the change
 * in expected categories won, and give a streaming plan re-forecast after each move. ANA-274: the drop is chosen for this week,
 * the move says when to make it, and what dropping a player who still plays today would give up is worked out and shown.
 */
const st = (category: string, win_pct: number, extra: Partial<CategoryStatus> = {}): CategoryStatus =>
  ({ category, win_pct, gap: 0, status: "in_play", ...extra }) as CategoryStatus;

describe("ANA-273: the forecast table", () => {
  const status = [
    st("PTS", 85, { reach_pct: 80 }), st("REB", 52), st("AST", 20, { reach_pct: 45 }), st("STL", 15, { reach_pct: 22 }),
    st("BLK", 75, { reach_pct: 60 }), st("TO", 100, { status: "decided", decided_for: "you" }), st("FG%", 45), st("FT%", 0, { status: "decided", decided_for: "opponent" }), st("3PM", 65),
  ];
  const f = buildForecast(status);
  test("buckets by win chance: 70 and up a likely win, 30 and under a likely loss, between them close", () => {
    expect(f.categories.map((c) => c.forecast)).toEqual(["likely_win", "close", "likely_loss", "likely_loss", "likely_win", "won", "close", "lost", "close"]);
  });
  test("priority: close high; a likely loss adds can bring back medium; a likely win the opponent can make close medium; else low", () => {
    expect(Object.fromEntries(f.categories.map((c) => [c.category, c.priority]))).toEqual({ PTS: "low", REB: "high", AST: "medium", STL: "low", BLK: "medium", TO: "low", "FG%": "high", "FT%": "low", "3PM": "high" });
    expect(priorityOf(st("X", 25, { reach_pct: 31 })).why).toBe("reachable");
  });
  test("targets: high first, closest to even first, then medium; flips needed to win most", () => {
    expect(f.targets).toEqual(["REB", "FG%", "3PM", "BLK", "AST"]);
    expect(f.likely_wins).toBe(3);
    expect(f.flips_needed).toBe(2);
  });
  test("trade-offs: gains and costs of 2 points or more, and which gains are targets", () => {
    expect(tradeOffs({ REB: [52, 60], "FG%": [45, 40], PTS: [85, 86], STL: [15, 18] }, f.targets)).toEqual({ gains: ["REB", "STL"], costs: ["FG%"], targets_hit: ["REB"] });
  });
  test("re-forecast after the moves: decided rows stay, the rest move bucket", () => {
    const r = reforecast(f, { REB: 72, AST: 35, TO: 50 });
    expect(r.find((x) => x.category === "REB")!.forecast).toBe("likely_win");
    expect(r.find((x) => x.category === "AST")!.forecast).toBe("close");
    expect(r.find((x) => x.category === "TO")!.forecast).toBe("won");
  });
  test("the free-agent lists are read by streaming priority, decided categories left out", () => {
    expect(sortOrder(status)).toEqual(["REB", "FG%", "3PM", "BLK", "AST", "PTS", "STL"]);
  });
});

describe("ANA-273: the streaming plan from a plan re-run", () => {
  const timing = (text: string) => ({ by: day(4), today: false, games_kept: 0, text });
  const plan = {
    adds_used: 2, adds_left: 3, no_moves_week_win_pct: 40, plan_week_win_pct: 55, each: { no_moves: 4.2, plan: 4.9 },
    steps: [
      { add: "A", drop: "X", date: day(4), week_win_pct: 50, delta_points: 10, timing: timing("Do after tonight's games"), expected_categories: 4.6, delta_categories: 0.4, categories_pct: { REB: [52, 64], "FG%": [45, 42] } as Record<string, [number, number]> },
      { add: "B", drop: "A", date: day(5), week_win_pct: 55, delta_points: 5, timing: timing("Do by Sat"), provisional: true as const, expected_categories: 4.9, delta_categories: 0.3, categories_pct: { REB: [64, 70], "3PM": [65, 72] } as Record<string, [number, number]> },
    ],
    spots: [{ spots: 1, adds_used: 2, week_win_pct: 55, expected_categories: 4.9, moves: [] }, { spots: 2, adds_used: 3, week_win_pct: 58, expected_categories: 5.0, moves: [{ add: "A", drop: "X", date: day(4) }] }],
  };
  const f = buildForecast([st("REB", 52), st("FG%", 45), st("3PM", 65)]);
  const p = waiverPlanOf(plan, f)!;
  test("each step: when, the result with it, its gains and costs", () => {
    expect(p.steps.map((s) => [s.add, s.drop, s.when, s.expected_categories, s.delta_categories])).toEqual([["A", "X", "Do after tonight's games", 4.6, 0.4], ["B", "A", "Do by Sat", 4.9, 0.3]]);
    expect(p.steps[0]!.gains).toEqual(["REB"]);
    expect(p.steps[0]!.costs).toEqual(["FG%"]);
    expect(p.steps[1]!.provisional).toBe(true);
    expect(p.before.expected_categories).toBe(4.2);
    expect(p.after.expected_categories).toBe(4.9);
  });
  test("the forecast after the last step, and a second spot when it adds enough", () => {
    expect(p.forecast_after!.find((x) => x.category === "REB")!.win_pct).toBe(70);
    expect(p.two_spots!.expected_categories).toBe(5.0);
  });
  test("no steps, no plan", () => {
    expect(waiverPlanOf({ ...plan, steps: [] }, f)).toBeUndefined();
  });
});

describe("ANA-274: this week's drop and its timing", () => {
  test("close alternatives: within the drop margin, not the add, weakest first, at most two", () => {
    const roster = [{ id: 1, name: "Drop", value: 1 }, { id: 2, name: "Near", value: 2 }, { id: 3, name: "Nearer", value: 1.2 }, { id: 4, name: "Far", value: 3 }, { id: 5, name: "Also", value: 2.4 }];
    expect(liveDropAlternatives(roster, { id: 9 }, roster[0]!)).toEqual(["Nearer", "Near"]);
  });
  test("the live re-run's pick among the drops tried, with its timing and the other drops", () => {
    const mv = (drop: string) => ({ add: "A", drop, days_played: [day(5)], counted_days: [day(5)], full_days: [], week_win_pct: 50, delta_points: 2, addable: true, expected_categories: 4.5, delta_categories: 0.2, drop_games_left: [], timing: { by: day(5), today: false, games_kept: 0, text: "Do by Sat" } });
    const d = { streaming: { moves: [mv("Y")], drop_options: [{ drop: "Y", delta_points: 2, delta_categories: 0.2 }, { drop: "X", delta_points: 1, delta_categories: 0.1 }] } };
    const t = thisMatchupOf(d as never, "A", "X", ["Y"])!;
    expect(t.drop).toBe("Y");
    expect(t.timing!.text).toBe("Do by Sat");
    expect(t.other_drops).toEqual([{ drop: "X", delta_categories: 0.1, delta_points: 1 }]);
    expect(thisMatchupOf(d as never, "A", "X")).toBeUndefined();
  });

  // Every roster player counts (13 slots): a drop from an early team plays today (Friday); the late free agents play Sat and Sun.
  const league = { teams: 12, roster_spots: 13, format: "h2h_each_category", lineup_lock: "daily" };
  const banked = { pts: 300, reb: 120, ast: 70, stl: 18, blk: 12, fg3m: 35, tov: 40, fgm: 110, fga: 230, ftm: 45, fta: 58 };
  const games_left = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 2]));
  const w = analyze({
    league, roster: mine.map(ref), as_of: day(4),
    waiver: { candidates: free.map(ref), horizon_weeks: 1, weeks: 300, lineup_slots: 13, top: 3, adds_left: 3 },
    matchup: { week_start: day(0), weeks: 300, lineup_slots: 13, opponent: other.map(ref), opponent_name: "Team Rival", so_far: { you: banked, opponent: banked, games_left }, daily: {} },
  } as never, snapshot).waiver!;
  const moves = w.moves.filter((m) => m.this_matchup);

  test("the forecast table and each move's trade-offs come with the live waiver", () => {
    expect(w.forecast!.categories.length).toBe(9);
    for (const m of moves) expect(m.trade_offs).toBeDefined();
    expect(renderWaiverCard(w.card!)).toContain("Streaming priority");
  }, 180000);
  test("the row's drop is this week's pick, and the move says when to make it", () => {
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      expect(m.drop).toBe(m.this_matchup!.drop!);
      expect(m.this_matchup!.timing).toBeDefined();
    }
  }, 180000);
  test("a drop who plays today: made after tonight's games, the game kept counted, and the cost of moving now worked out", () => {
    const m = moves.find((x) => x.drop !== null && x.this_matchup!.drop_games_left?.includes(day(4)));
    expect(m).toBeDefined();
    const t = m!.this_matchup!.timing!;
    expect(t.text).toBe("Do after tonight's games");
    expect(t.games_kept).toBeGreaterThanOrEqual(1);
    expect(t.if_today!.delta_categories!).toBeLessThanOrEqual(0);
    const row = w.card!.rows.find((r) => r.add === m!.add)!;
    expect(row.when).toBe("Do after tonight's games");
    expect(row.if_today!.games_lost).toBe(t.games_kept);
    expect(renderWaiverCard(w.card!)).toContain(`Dropping ${m!.drop} today gives up ${t.games_kept} game`);
  }, 180000);
  test("the streaming plan over the live moves: first move and follow-ups, re-forecast", () => {
    const p = w.streaming_plan!;
    expect(p.steps.length).toBeGreaterThan(0);
    expect(p.steps.length).toBeLessThanOrEqual(3);
    expect(p.after.expected_categories!).toBeGreaterThanOrEqual(p.before.expected_categories!);
    expect(p.forecast_after!.length).toBe(9);
    expect(renderWaiverCard(w.card!)).toContain("Streaming plan");
  }, 180000);
});
