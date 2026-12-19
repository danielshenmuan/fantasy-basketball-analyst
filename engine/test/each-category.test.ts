import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { simulateWeeks, type WeeklyTotals } from "../src/matchup";
import { simulateAny, anyTotals, baseOf, parseCategories } from "../src/anycat";
import { formatOf, FORMAT_ASSUMED_NOTE, eachWording } from "../src/eachcat";
import { runOutlook, type WeekWin } from "../src/outlook";
import { objective, type Score } from "../src/moves";

/**
 * Issue #51: Yahoo "Head-to-Head - Categories" (ESPN H2H_CATEGORY) counts every category as its own win, loss or tie. Those
 * leagues get category-count headlines and moves ranked by the change in expected categories won; one-win leagues are unchanged.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) {
  const k = i % 7;
  days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
const candidates = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i)).slice(0, 9).map((i) => ({ name: nm(i) }));
const EACH = { teams: 12, roster_spots: 13, format: "h2h_each_category" as const };
const ONE = { teams: 12, roster_spots: 13, format: "h2h_one_win" as const };

describe("the format setting", () => {
  test("each-category, one win, points, roto; a tie is worth half by default", () => {
    expect(formatOf({ format: "h2h_each_category" })).toEqual({ each: { tieValue: 0.5 } });
    expect(formatOf({ format: "h2h_each_category", tie_value: 0 })).toEqual({ each: { tieValue: 0 } });
    expect(formatOf({ format: "h2h_one_win" })).toEqual({});
    expect(formatOf({ format: "points", scoring: { PTS: 1 } })).toEqual({});
    expect(formatOf({ format: "roto" })).toEqual({});
  });
  test("never silently: an older card (no format, or 'h2h') is one win, with a warning that says how to set it", () => {
    expect(formatOf({})).toEqual({ note: FORMAT_ASSUMED_NOTE });
    expect(formatOf({ format: "h2h" })).toEqual({ note: FORMAT_ASSUMED_NOTE });
    expect(FORMAT_ASSUMED_NOTE).toContain("assumed one win");
    expect(FORMAT_ASSUMED_NOTE).toContain("h2h_each_category");
    const o = analyzeLeague({ league: { teams: 12, roster_spots: 13 }, roster }, snapshot);
    expect(o.warnings[0]).toBe(`WARNING: ${FORMAT_ASSUMED_NOTE}`);
    const set = analyzeLeague({ league: ONE, roster }, snapshot);
    expect(set.warnings).toEqual([]);
  });
  test("refuses what does not fit", () => {
    expect(() => formatOf({ format: "most_categories" })).toThrow(/league.format must be one of/);
    expect(() => formatOf({ format: "h2h_each_category", tie_value: 2 })).toThrow(/tie_value/);
    expect(() => formatOf({ format: "points" })).toThrow(/needs league.scoring/);
  });
});

describe("the simulation: each category its own result", () => {
  const t = (k: number): WeeklyTotals => ({ pts: 600 * k, reb: 250 * k, ast: 140 * k, stl: 30 * k, blk: 20 * k, fg3m: 70 * k, tov: 70 * k, fgm: 220 * k, fga: 470 * k, ftm: 90 * k, fta: 115 * k });
  const r = simulateWeeks(t(1.02), [t(1)], { weeks: 4000, seed: 3, eachCategory: { tieValue: 0.5 } });
  const e = r.each!;
  test("expected wins, losses and ties add up to the categories; the score counts a tie half", () => {
    expect(e.wins + e.losses + e.ties).toBeCloseTo(9, 9);
    expect(e.score).toBeCloseTo(e.wins + 0.5 * e.ties, 9);
    expect(e.wins).toBeCloseTo(Object.values(r.categories).reduce((a, b) => a + b, 0), 9);
    expect(e.ties).toBeCloseTo(Object.values(r.categoryTies).reduce((a, b) => a + b, 0), 9);
  });
  test("whole-number totals: ties happen in the small counting categories, not in points", () => {
    expect(r.categoryTies.STL).toBeGreaterThan(0.01);
    expect(r.categoryTies.BLK).toBeGreaterThan(0.01);
    expect(r.categoryTies.PTS).toBeLessThan(r.categoryTies.STL);
  });
  test("results are W-L-T strings with chances that add to 1, most likely first", () => {
    expect(e.results.reduce((a, [, p]) => a + p, 0)).toBeCloseTo(1, 9);
    for (const [k] of e.results) { const [w, l, x] = k.split("-").map(Number); expect(w! + l! + x!).toBe(9); }
    expect(e.results[0]![1]).toBeGreaterThanOrEqual(e.results[1]![1]);
  });
  test("one-win runs are unchanged by the option's existence", () => {
    const a = simulateWeeks(t(1.02), [t(1)], { weeks: 3000, seed: 3 });
    expect(a.each).toBeUndefined();
    expect(simulateWeeks(t(1.02), [t(1)], { weeks: 3000, seed: 3 })).toEqual(a);
  });
  test("custom category lists: the same rule (counting categories whole, ratios not)", () => {
    const codes = parseCategories(["PTS", "REB", "AST", "STL", "BLK", "3PM", "TO", "FG%", "DD"]);
    const players = fixture.slice(0, 26).map((p) => ({ base: baseOf(ext(p.averages), []), games: 3, value: 1 }));
    const me = anyTotals(players.slice(0, 13), 13), op = anyTotals(players.slice(13), 13);
    const x = simulateAny(me, [op], codes, { weeks: 3000, seed: 2, eachCategory: { tieValue: 0.5 } });
    expect(x.each!.wins + x.each!.losses + x.each!.ties).toBeCloseTo(codes.length, 9);
    expect(x.categoryTies["FG%"]).toBe(0);
  });
});

describe("moves are ranked by expected categories won", () => {
  test("the objective: expected category score in each-category leagues, week win chance otherwise", () => {
    const one: Score = { weekWin: 0.4, categories: {} };
    const each: Score = { weekWin: 0.4, categories: {}, each: { wins: 4.1, ties: 0.2, score: 4.2, tieValue: 0.5 } };
    expect(objective(one)).toBe(0.4);
    expect(objective(each)).toBe(4.2);
  });
  const waiver = (league: AnalyzeInput["league"]) =>
    analyze({ league, roster, waiver: { weeks: 600, lineup_slots: 10, horizon_weeks: 1, candidates, top: 5, adds_left: 2 } }, snapshot).waiver!;
  const we = waiver(EACH), wo = waiver(ONE);
  test("waiver (each-category): category numbers on every move, ranked by the add's effect in categories", () => {
    expect(we.baseline_expected_categories).toBeGreaterThan(0);
    expect(we.moves.length).toBeGreaterThan(0);
    for (const m of we.moves) {
      expect(m.delta_categories).toBeGreaterThan(0);
      expect(m.add_effect_categories).toBeCloseTo(m.delta_categories! - m.drop_only_categories!, 1);
      expect(m.expected_categories).toBeCloseTo(we.baseline_expected_categories! + m.delta_categories!, 1);
      // each category's part adds up to the change (rounding aside)
      const sum = Object.values(m.categories_delta!).reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - m.delta_categories!)).toBeLessThan(0.06);
    }
    const total = we.moves.map((m) => m.delta_categories!); // issue #187: ranked by total gain
    expect([...total].sort((a, b) => b - a)).toEqual(total);
    expect(we.best_use_of_adds!.delta_categories).toBeGreaterThan(0);
    expect(we.assumptions.join(" ")).toContain("expected categories won");
  });
  test("waiver (one win): no category-count fields, ranked by week win chance", () => {
    expect(wo.baseline_expected_categories).toBeUndefined();
    for (const m of wo.moves) expect(m.delta_categories).toBeUndefined();
    const total = wo.moves.map((m) => m.delta_points); // issue #187: ranked by total gain
    expect([...total].sort((a, b) => b - a)).toEqual(total);
  });
  test("trade (each-category): before, after and change in expected categories, per category", () => {
    const t = analyze({ league: EACH, roster, trade: { weeks: 600, lineup_slots: 10, horizon: "weeks", horizon_weeks: 1, give: [roster[0]!], get: [opponent[0]!], other_roster: opponent } }, snapshot).trade!;
    const y = t.you!;
    expect(y.delta_categories).toBeCloseTo(y.after_expected_categories! - y.before_expected_categories!, 1);
    expect(Object.keys(y.categories_delta!).length).toBe(9);
    const o = analyze({ league: ONE, roster, trade: { weeks: 600, lineup_slots: 10, horizon: "weeks", horizon_weeks: 1, give: [roster[0]!], get: [opponent[0]!] } }, snapshot).trade!;
    expect(o.you!.delta_categories).toBeUndefined();
  });
  test("trade search (each-category): offers raise your expected categories by a real amount and are fair to them (issue #106)", () => {
    const t = analyze({ league: EACH, roster, trade: { weeks: 300, lineup_slots: 10, horizon: "weeks", horizon_weeks: 1, search: true, other_roster: opponent, top: 3 } }, snapshot).trade!;
    for (const o of t.offers!) { expect(o.you.delta_categories!).toBeGreaterThanOrEqual(0.02); expect(o.other_team.delta_categories!).toBeGreaterThanOrEqual(Math.max(-0.05, -o.you.delta_categories!)); }
    expect(t.explain).not.toContain("week win chance");
  });
});

describe("matchup, streaming and the plan, daily lineups (each-category)", () => {
  const run = (lg: object, extra: object = {}) =>
    analyze({ league: { ...lg, lineup_lock: "daily" }, roster, as_of: day(0), matchup: { week_start: day(0), weeks: 600, lineup_slots: 10, opponent, ...extra, daily: { stream: { candidates, adds_left: 3 } } } } as AnalyzeInput, snapshot).matchup!;
  const m = run(EACH), o = run(ONE);
  test("matchup headline: expected categories won, the most likely result, each category's win and tie chance", () => {
    const e = m.each_category!;
    expect(e.categories_total).toBe(9);
    expect(e.expected_wins + e.expected_losses + e.expected_ties).toBeCloseTo(9, 1);
    expect(e.most_likely).toMatch(/^\d-\d-\d$/);
    expect(Object.keys(e.category_ties_pct)).toHaveLength(9);
    expect(m.card.each!.expected).toBe(m.daily!.each_category!.expected_categories_won);
    expect(m.card.each!.total).toBe(9);
    expect(o.each_category).toBeUndefined();
    expect(o.card.each).toBeUndefined();
  });
  test("streaming moves and plan steps carry expected categories; the plan's every step raises them", () => {
    const s = m.daily!.streaming!, p = m.daily!.stream_plan!;
    expect(s.baseline_expected_categories).toBeDefined();
    const sc = s.moves.map((x) => x.expected_categories!);
    expect([...sc].sort((a, b) => b - a)).toEqual(sc);
    expect(p.each).toBeDefined();
    for (const st of p.steps) expect(st.delta_categories!).toBeGreaterThan(0);
    expect(p.each!.plan).toBeCloseTo(p.each!.no_moves + p.each!.delta_categories, 2);
    expect(m.daily!.each_category).toBeDefined();
    expect(o.daily!.stream_plan!.each).toBeUndefined();
  });
  test("a live week (so_far) still adds up", () => {
    const zero = { pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 };
    const x = analyze({ league: EACH, roster, matchup: { week_start: day(0), weeks: 600, lineup_slots: 10, opponent, so_far: { you: { ...zero, stl: 9, blk: 4 }, opponent: { ...zero, stl: 9, blk: 9 }, remaining_share: 0.5 } } }, snapshot).matchup!;
    const e = x.each_category!;
    expect(e.expected_wins + e.expected_losses + e.expected_ties).toBeCloseTo(9, 1);
  });
  test("a two-week matchup period works in both formats", () => {
    const lg = { matchup_periods: [{ start: day(0), end: day(13) }] };
    const a = analyze({ league: { ...EACH, ...lg }, roster, matchup: { week_start: day(0), weeks: 600, lineup_slots: 10, opponent } }, snapshot).matchup!;
    const b = analyze({ league: { ...ONE, ...lg }, roster, matchup: { week_start: day(0), weeks: 600, lineup_slots: 10, opponent } }, snapshot).matchup!;
    expect(a.matchup_period!.days).toBe(14);
    expect(a.each_category!.categories_total).toBe(9);
    expect(b.each_category).toBeUndefined();
  });
});

describe("outlook: category records", () => {
  const ww: WeekWin = (_w, _r, _o, n) => {
    const r = simulateWeeks({ pts: 610, reb: 250, ast: 140, stl: 30, blk: 20, fg3m: 70, tov: 70, fgm: 220, fga: 470, ftm: 90, fta: 115 },
      [{ pts: 600, reb: 250, ast: 140, stl: 30, blk: 20, fg3m: 70, tov: 70, fgm: 220, fga: 470, ftm: 90, fta: 115 }], { weeks: n, seed: 1, eachCategory: { tieValue: 0.5 } });
    return { win: r.weekWin, tie: 0, source: "schedule", each: r.each };
  };
  const inp = {
    record: { wins: 24, losses: 29, ties: 1 }, weeks: 400, runs: 1500,
    remaining: Array.from({ length: 4 }, (_, i) => ({ week_start: addDays("2026-11-30", 7 * i) })),
    playoffs: { teams: 4, first_week: "2027-01-04" },
    standings: Array.from({ length: 7 }, (_, i) => ({ team: `T${i}`, wins: 22 + i, losses: 31 - i, ties: 1 })),
  };
  const out = runOutlook(inp, [], ww, 1, { categories: 9, tieValue: 0.5 });
  test("the projected record adds 9 category results a week", () => {
    const r = out.expected_final_record!;
    expect(r.wins + r.losses + r.ties).toBeCloseTo(54 + 36, 0);
    expect(out.expected_final_wins).toBeGreaterThan(24);
    expect(out.per_week[0]!.expected_categories).toBeGreaterThan(4);
    expect(out.per_week[0]!.most_likely).toMatch(/^\d-\d-\d$/);
    expect(out.playoffs!.make_pct).toBeGreaterThan(0);
    expect(out.card).toBeUndefined();
  });
  test("a record that is not a multiple of the categories is flagged", () => {
    const bad = runOutlook({ ...inp, record: { wins: 5, losses: 3 } }, [], ww, 1, { categories: 9, tieValue: 0.5 });
    expect(bad.assumptions[0]).toContain("not a multiple of 9");
  });
  test("one-win outlooks are unchanged: no category record", () => {
    const one = runOutlook({ ...inp, record: { wins: 3, losses: 3 }, standings: inp.standings.map((s) => ({ team: s.team, wins: 3, losses: 3 })) }, [], ww, 1);
    expect(one.expected_final_record).toBeUndefined();
    expect(one.expected_final_wins).toBeLessThanOrEqual(7);
  });
  test("through the analyzer: the card shows the projected category record", () => {
    const o = analyzeLeague({
      league: EACH, roster, team_name: "Cats",
      outlook: { record: { wins: 24, losses: 29, ties: 1 }, weeks: 200, runs: 800, remaining: [{ week_start: day(0) }, { week_start: day(7) }], playoffs: { teams: 4, first_week: day(21) }, standings: inp.standings },
    }, snapshot).outlook!;
    expect(o.each_category).toEqual({ categories: 9, tie_value: 0.5 });
    expect(o.card!.header.record).toBe("24–29–1");
    expect(o.card!.projected_record).toMatch(/^\d+–\d+–\d+$/);
  });
});

describe("wording", () => {
  test("week win chance becomes expected categories won", () => {
    expect(eachWording("does not improve your weekly win chance")).toBe("does not improve your expected categories won");
    expect(eachWording("None raises your week win chance.")).toBe("None raises your expected categories won.");
  });
});
