import { describe, expect, test } from "bun:test";
import { analyze, analyzeLeague, type AnalyzeInput } from "../src";
import { scoreRoster, type Entry, type MoveEnv } from "../src/moves";
import { weeklyTotals } from "../src/matchup";
import type { SeasonAverages } from "../src/types";
import { earlyBench, fixture, free, lateBench, mine, nm, other, ref, snapshot, starters, sweetener, teamOf, EARLY } from "./daily-moves.fixture";

/**
 * Issue #40: in a daily-lock league, trades and waivers are scored with the daily model. There is no fixed starter/bench line:
 * each day the players placed in the counted slots count, and nobody else does that day. Weekly-lock leagues are unchanged.
 */
const W = 2000;
const daily = { teams: 14, roster_spots: 13, lineup_lock: "daily" as const };
const weekly = { teams: 14, roster_spots: 13, lineup_lock: "weekly" as const };
const CUSTOM = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO", "DD"];
const SCORING = { PTS: 1, REB: 1.2, AST: 1.5, STL: 3, BLK: 3, TO: -1 };
const formats: { name: string; extra: Partial<AnalyzeInput["league"]> }[] = [
  { name: "standard nine", extra: {} },
  { name: "custom categories", extra: { categories: CUSTOM } },
  { name: "points", extra: { scoring: SCORING } },
];
const run = (league: AnalyzeInput["league"], x: Partial<AnalyzeInput>) => analyzeLeague({ league, roster: mine.map(ref), ...x } as AnalyzeInput, snapshot) as ReturnType<typeof analyze>;
const trade = (league: AnalyzeInput["league"], give: number[], get: number[]) =>
  run(league, { trade: { weeks: W, lineup_slots: 10, give: give.map(ref), get: get.map(ref), other_roster: other.map(ref) } }).trade!;

describe("trades in a daily-lock league (#40)", () => {
  for (const f of formats) {
    test(`${f.name}: a bench-only sweetener has no value in a weekly league and has value in a daily one`, () => {
      // Roster-neutral package: their bench player thrown in, your early-team bench player (never in a counted slot) sent back.
      const core = (lg: AnalyzeInput["league"]) => trade(lg, [starters[9]!], [lateBench[3]!]).you.delta_points;
      const pkg = (lg: AnalyzeInput["league"]) => trade(lg, [starters[9]!, earlyBench[2]!], [lateBench[3]!, sweetener]).you.delta_points;
      expect(pkg({ ...weekly, ...f.extra })).toBe(core({ ...weekly, ...f.extra }));
      expect(pkg({ ...daily, ...f.extra }) - core({ ...daily, ...f.extra })).toBeGreaterThan(1);
    });
  }
  test("roster spots matter in a daily league: a side over them drops its lowest-valued player, open spots get replacement-level players", () => {
    // 1-for-2 into a full roster: your lowest-valued player goes (an early-team bench player who never gets a counted slot),
    // so it scores like sending him back explicitly.
    // Which early bench player is lowest-valued depends on the ranking value's weights (issue #127), so read it from the output.
    const overT = trade(daily, [starters[9]!], [lateBench[3]!, sweetener]);
    const gone = overT.you.roster_rule!.dropped;
    expect(gone).toHaveLength(1);
    const cut = earlyBench.find((i) => nm(i) === gone[0]);
    expect(cut).toBeDefined();
    const pkg = trade(daily, [starters[9]!, cut!], [lateBench[3]!, sweetener]).you.delta_points;
    expect(Math.abs(overT.you.delta_points - pkg)).toBeLessThan(1);
    // 2-for-1: the open spot is filled by a replacement-level player, not left empty.
    const under = trade(daily, [starters[9]!, earlyBench[2]!], [lateBench[3]!]).you.delta_points;
    const core = trade(daily, [starters[9]!], [lateBench[3]!]).you.delta_points;
    expect(under).toBeGreaterThanOrEqual(core - 1);
    expect(trade(daily, [starters[9]!], [lateBench[3]!]).assumptions.join(" ")).toContain("lowest-valued");
  });
  test("the trade output says how a daily league is scored, in the owner's words", () => {
    const o = trade(daily, [starters[9]!], [lateBench[3]!]);
    const text = o.assumptions.join(" ");
    expect(text).toContain("no fixed starter/bench line");
    expect(text).toContain("counted slots");
    expect(text).not.toContain("Fantasy Value");
    const w = trade(weekly, [starters[9]!], [lateBench[3]!]).assumptions.join(" ");
    expect(w).not.toContain("no fixed starter/bench line");
  });
  test("search finds bench-for-bench swaps that fill both teams' idle days only in a daily league", () => {
    const search = (league: AnalyzeInput["league"]) => run(league, { trade: { weeks: W, lineup_slots: 10, search: true, other_roster: other.map(ref), top: 200 } }).trade!.offers!;
    const benchSwap = (o: { give: string; get: string }) => earlyBench.some((i) => ref(i).name === o.give) && lateBench.slice(0, 3).some((i) => ref(i).name === o.get);
    expect(search(weekly).some(benchSwap)).toBe(false);
    const d = search(daily).filter(benchSwap);
    expect(d.length).toBeGreaterThan(0);
    for (const o of d) { expect(o.you.delta_points).toBeGreaterThan(0); expect(o.other_team.delta_points).toBeGreaterThanOrEqual(0); }
  }, 60000);
});

describe("waivers in a daily-lock league (#40)", () => {
  for (const f of formats) {
    test(`${f.name}: a player below every starter is ranked when his games fall on the roster's idle days`, () => {
      const w = run({ ...weekly, ...f.extra }, { waiver: { weeks: W, lineup_slots: 10, candidates: [ref(sweetener)] } }).waiver!;
      expect(w.moves.length).toBe(0);
      expect(["bench-only", "no-gain-from-add"]).toContain(w.not_ranked[0]!.reason);
      const d = run({ ...daily, ...f.extra }, { waiver: { weeks: W, lineup_slots: 10, candidates: [ref(sweetener)], adds_left: 1 } }).waiver!;
      expect(d.moves.length).toBe(1);
      expect(d.moves[0]!.delta_points).toBeGreaterThan(0);
      // The drop is a player who never gets a counted slot: an early-team bench player.
      expect(earlyBench.map((i) => ref(i).name)).toContain(d.moves[0]!.drop!);
      expect(d.best_use_of_adds!.moves.map((m) => m.add)).toEqual([ref(sweetener).name]);
      expect(d.best_use_of_adds!.delta_points).toBeGreaterThan(0);
    });
  }
  test("a player who never gets a counted slot on any day is not ranked, explained in daily terms", () => {
    const early = fixture.map((_, i) => i).filter((i) => EARLY.includes(teamOf(i)));
    const weakEarly = early[early.length - 40]!;
    const d = run(daily, { waiver: { weeks: W, lineup_slots: 10, candidates: [ref(weakEarly)] } }).waiver!;
    expect(d.moves.length).toBe(0);
    const u = d.not_ranked[0]!;
    expect(u.reason).toBe("bench-only");
    expect(u.explanation).not.toContain("sitting all week");
    expect(u.explanation).toContain("counted slot");
  });
  test("weekly-lock waiver explanations keep the weekly wording", () => {
    const w = run(weekly, { waiver: { weeks: W, lineup_slots: 10, candidates: [ref(sweetener)] } }).waiver!;
    expect(w.not_ranked[0]!.explanation).toContain("sitting all week");
  });
});

describe("weekly-lock leagues are unchanged (#40)", () => {
  // Numbers produced by the engine before #40 (same inputs, same seed); re-pinned for issue #127 (measured weights move the
  // Fantasy Value, so the simulated typical opponents and the candidate order). Custom and points leagues did not move.
  const give = [ref(starters[9]!), ref(earlyBench[0]!)], get = [ref(lateBench[3]!), ref(lateBench[4]!)];
  for (const lock of ["weekly", undefined] as const) {
    const league = { teams: 14, roster_spots: 13, ...(lock ? { lineup_lock: lock } : {}) };
    test(`lineup_lock ${lock ?? "omitted"}: trade and waiver numbers are exactly as before`, () => {
      const tr = analyze({ league, roster: mine.map(ref), trade: { weeks: W, lineup_slots: 10, give, get, other_roster: other.map(ref) } }, snapshot).trade!;
      expect([tr.you.before_week_win_pct, tr.you.after_week_win_pct, tr.you.delta_points]).toEqual([32, 36, 3.3]);
      expect([tr.other_team!.before_week_win_pct, tr.other_team!.after_week_win_pct, tr.other_team!.delta_points]).toEqual([89, 89, 0]);
      const wv = analyze({ league, roster: mine.map(ref), waiver: { weeks: W, lineup_slots: 10, candidates: free.map(ref), adds_left: 2 } }, snapshot).waiver!;
      expect(wv.baseline_week_win_pct).toBe(32);
      expect(wv.moves.map((m) => m.delta_points)).toEqual([3.2, 2.6, 2.1, 2.1, 1.2, 0.9, 0.8, 0.3]); // issue #187: ranked by total gain
      expect([wv.best_use_of_adds!.week_win_pct, wv.best_use_of_adds!.delta_points]).toEqual([37, 5.1]);
      const one = { weeks: W, lineup_slots: 10, give: [ref(starters[9]!)], get: [ref(lateBench[3]!)], other_roster: other.map(ref) };
      const cu = (analyzeLeague({ league: { ...league, categories: CUSTOM }, roster: mine.map(ref), trade: one }, snapshot) as any).trade;
      expect([cu.you.delta_points, cu.other_team.delta_points]).toEqual([0, 0]);
      const pt = (analyzeLeague({ league: { ...league, scoring: SCORING }, roster: mine.map(ref), trade: one }, snapshot) as any).trade;
      expect([pt.you.delta_points, pt.you.expected_week_points_delta, pt.other_team.delta_points]).toEqual([4.1, 20, 0]);
      // About 4.5s of seeded simulation on its own (a 14-candidate waiver with 2 adds is most of it), so the 5s default fails under full-suite load.
    }, 60000);
  }
  test("a daily league without a day-by-day schedule falls back to the weekly model and says so", () => {
    const { days: _d, ...rest } = snapshot.schedule!;
    const weeks = [{ start: "2026-11-23", games: { E1: 3, E2: 3, E3: 3, L1: 4, L2: 4, L3: 4 } }];
    const noDays = { ...snapshot, schedule: { ...rest, weeks } };
    const o = (lock: "daily" | "weekly") => analyze({ league: { teams: 14, roster_spots: 13, lineup_lock: lock }, roster: mine.map(ref), trade: { weeks: W, lineup_slots: 10, give: [ref(starters[9]!)], get: [ref(lateBench[3]!)] } }, noDays).trade!;
    expect(o("daily").you).toEqual(o("weekly").you);
    expect(o("daily").assumptions.join(" ")).toContain("day-by-day");
  });
});

describe("scoreRoster with daily lineups (#40)", () => {
  const avg = (o: Partial<SeasonAverages> = {}): SeasonAverages => ({ pts: 15, reb: 5, ast: 3, stl: 1, blk: 0.5, fg3m: 1.5, fg_pct: 0.46, ft_pct: 0.8, turnovers: 2, fga: 11, fta: 3, fgm: 5.06, ftm: 2.4, ...o });
  let id = 1;
  const e = (team: string, value: number): Entry => ({ id: id++, name: `p${id}`, averages: avg(), team, value });
  const days = ["d1", "d2", "d3", "d4", "d5", "d6", "d7"];
  const plays: Record<string, string[]> = { A: ["d1", "d3", "d5"], B: ["d2", "d4", "d6", "d7"] };
  const opp = weeklyTotals(Array.from({ length: 5 }, () => ({ averages: avg(), games: 3.5, value: 1 })), 5);
  const base = { slots: 5, simWeeks: 2000, seed: 3, replacement: e("A", 0) };
  const week = { start: "2026-11-23", gamesFor: (t?: string) => plays[t!]!.length, opponents: [opp] };
  const dailyEnv: MoveEnv = { ...base, weeks: [{ ...week, daily: { days, gamesOn: (x: Entry) => new Map(plays[x.team!]!.map((d) => [d, 1])) } }] };
  const weeklyEnv: MoveEnv = { ...base, weeks: [week] };
  const five = Array.from({ length: 5 }, (_, i) => e("A", 10 - i));
  test("a bench player whose team plays on the starters' idle days raises the score; in the weekly model he does not", () => {
    const withBench = [...five, e("B", 1)];
    expect(scoreRoster(withBench, weeklyEnv).weekWin).toBe(scoreRoster(five, weeklyEnv).weekWin);
    expect(scoreRoster(withBench, dailyEnv).weekWin).toBeGreaterThan(scoreRoster(five, dailyEnv).weekWin + 0.05);
  });
  test("a bench player on the starters' own days adds nothing: each day only the counted slots count", () => {
    expect(scoreRoster([...five, e("A", 1)], dailyEnv).weekWin).toBe(scoreRoster(five, dailyEnv).weekWin);
  });
});
