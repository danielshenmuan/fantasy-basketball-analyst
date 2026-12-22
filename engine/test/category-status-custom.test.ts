import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import type { AnyAnalyzeOutput } from "../src/analyzeAny";
import { addDays } from "../src/availability";
import { anyStatusOps, classifyWith, DECIDED_MIN_SHARE_PLAYED, expectedOver, gapText, type AnyStatusSide } from "../src/catstatus";
import { zeroBase, type AnyTotals, type BaseTotals } from "../src/anycat";

/** Issue #54: decided / in play / swing for custom category lists, with the rule measured for the closest standard stat. */

const B = (x: Partial<BaseTotals> = {}): BaseTotals => ({ ...zeroBase(), ...x });
const A = (x: Partial<BaseTotals> = {}, dd: number[] = []): AnyTotals => ({ t: B(x), ddGames: dd, tdGames: [] });
const side = (banked: Partial<BaseTotals>, rem: Partial<BaseTotals>, share: number, dd: number[] = []): AnyStatusSide => ({ banked: B(banked), remaining: A(rem, dd), share });
const ops = anyStatusOps();

describe("custom stats: gap, best pickups, out of reach", () => {
  test("the gap: counting stats in their units, percentages in points, A/T in two decimals", () => {
    const me = side({ oreb: 20, fg3m: 30, fg3a: 80, ast: 60, turnovers: 20 }, {}, 0.5), opp = side({ oreb: 31, fg3m: 20, fg3a: 70, ast: 50, turnovers: 25 }, {}, 0.5);
    expect(ops.gap("OREB", me, opp)).toBe(-11);
    expect(ops.gap("3P%", me, opp)).toBe(8.9);
    expect(ops.gap("A/T", me, opp)).toBe(1);
    expect(gapText("A/T", -0.35)).toBe("A/T down 0.35");
    expect(gapText("3P%", 8.9)).toBe("3P% up 8.9 pts");
    expect(gapText("PF", -4)).toBe("PF up 4");
  });
  test("best pickups: the highest totals for a counting stat, the ratio raisers for A/T, none for fouls", () => {
    const s = side({ ast: 50, turnovers: 25 }, { ast: 20, turnovers: 10 }, 0.4);
    const pool = [A({ oreb: 5, ast: 2, turnovers: 4 }), A({ oreb: 9, ast: 10, turnovers: 1 }), A({ oreb: 1, ast: 1, turnovers: 0, pf: 9 })];
    expect(ops.bestAdds("OREB", s, pool, 1)).toEqual([pool[1]!]);
    expect(ops.bestAdds("A/T", s, pool, 3)).toEqual([pool[1]!, pool[2]!]); // the 2-for-4 add would lower his ratio
    expect(ops.bestAdds("PF", s, pool, 3)).toEqual([]);
  });
  test("double-doubles: out of reach only when every game left being one is still short", () => {
    const behind = side({ dd: 2 }, { dd: 1.2 }, 0.3, [0.4, 0.4, 0.4]), ahead = side({ dd: 6 }, {}, 0.3);
    expect(ops.outOfReach("DD", behind, ahead, 1)).toBe(true);
    expect(ops.outOfReach("DD", behind, side({ dd: 5 }, {}, 0.3), 1)).toBe(false);
  });
  test("a counting stat far behind with little left is out of reach; fouls: fewer wins", () => {
    expect(ops.outOfReach("OREB", side({ oreb: 10 }, { oreb: 3 }, 0.1), side({ oreb: 60 }, { oreb: 3 }, 0.1), 1)).toBe(true);
    expect(ops.outOfReach("OREB", side({ oreb: 10 }, { oreb: 30 }, 0.6), side({ oreb: 30 }, { oreb: 30 }, 0.6), 1)).toBe(false);
    expect(ops.outOfReach("PF", side({ pf: 80 }, { pf: 2 }, 0.1), side({ pf: 30 }, { pf: 2 }, 0.1), 1)).toBe(true);
  });
  test("the same guard and cutoff; a stat the data cannot test stays in play", () => {
    const o = {
      categories: ["OREB"], chance: { OREB: 0.001 }, me: side({ oreb: 20 }, { oreb: 20 }, 0.5), opponent: side({ oreb: 40 }, { oreb: 20 }, 0.5),
      pool: [] as AnyTotals[], adds: 0, scale: 1, simulate: () => ({ OREB: 0.001 }),
    };
    expect(classifyWith({ ...o, sharePlayed: DECIDED_MIN_SHARE_PLAYED - 0.01 }, ops)[0]!.status).toBe("in_play");
    expect(classifyWith({ ...o, sharePlayed: DECIDED_MIN_SHARE_PLAYED }, ops)[0]).toMatchObject({ status: "decided", reason: "reach_test", gap: -20 });
    expect(classifyWith({ ...o, sharePlayed: 0.9 }, anyStatusOps(new Set(["OREB"])))[0]).toEqual({ category: "OREB", win_pct: 0, gap: -20, status: "in_play", projected: { you: 40, opponent: 60 } });
  });
  test("a pick's expected totals in a custom stat", () => {
    const a = { pts: 10, reb: 8, ast: 4, stl: 1, blk: 1, fg3m: 2, fg3a: 5, fg_pct: 0.5, ft_pct: 0.8, fga: 8, fta: 2, turnovers: 2, oreb: 2, dreb: 6, dd_rate: 0.25, gp: 10, min: 30 } as never;
    expect(expectedOver(a, 4, ["OREB", "DD", "3P%", "A/T"])).toEqual({ OREB: 8, DD: 1, "3P%": 40, "3PA": 20, "A/T": 2 });
  });
});

// ---- a daily matchup late in the week, on an 11-category list ----------------------------------------------------------
const fixture = fx.players as unknown as PlayerSeason[];
const ext = (a: PlayerSeason["averages"], i: number, oreb = true) => ({
  ...a, ...(oreb ? { oreb: a.reb * 0.25 } : {}), dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, (a.reb * a.pts) / 400), td_rate: a.ast > 7 ? 0.05 : 0, _i: i,
});
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? i < 3 : t === "PHX" ? i >= 3 : t === "BOS" || t === "NYK" ? i % 2 === 0 : i % 2 === 1));
const nm = (i: number) => fixture[i]!.name;
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const rostered = new Set(rank.slice(30, 53));
const build = (orebForFreeAgents: boolean): Snapshot => ({
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: teamOf(i), seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages, i, orebForFreeAgents || rostered.has(i)) as never }] })),
  schedule: { source: "test", days },
});
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
const candidates = rank.slice(0, 40).filter((i) => !rostered.has(i) && teamOf(i) !== "MIA").slice(0, 8).map((i) => ({ name: nm(i) }));
const games_left = { PHX: 2, LAL: 1, DEN: 1, BOS: 1, NYK: 1, MIA: 0 };
const cats = ["Points", "Rebounds", "Offensive rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Double-doubles", "Field goal percentage", "3-point percentage", "A/T"];
const codes = ["PTS", "REB", "OREB", "AST", "STL", "BLK", "3PM", "DD", "FG%", "3P%", "A/T"];
const you = { fgm: 190, fga: 400, ftm: 90, fta: 115, fg3m: 60, fg3a: 170, oreb: 30, dreb: 90, ast: 130, stl: 38, blk: 22, turnovers: 70, dd: 4 };
const opp = { ...you, oreb: 330, dreb: 95, fg3a: 168 };
const run = (format: "h2h_one_win" | "h2h_each_category" = "h2h_one_win", orebForFreeAgents = true) => (analyzeLeague({
  league: { teams: 12, roster_spots: 13, lineup_lock: "daily", categories: cats, format }, roster, as_of: day(5),
  matchup: { week_start: day(0), weeks: 600, lineup_slots: 10, opponent, so_far: { you, opponent: opp, games_left } as never, daily: { stream: { candidates, adds_left: 2 } } },
}, build(orebForFreeAgents)) as AnyAnalyzeOutput).matchup!;

describe("an 11-category league: decided categories listed once, no pick explained by them", () => {
  for (const format of ["h2h_one_win", "h2h_each_category"] as const) {
    const m = run(format);
    const st = m.category_status!;
    test(`${format}: OREB, down 300 with two days left, is decided; every category is labelled, in the league's order`, () => {
      expect(st.share_played).toBeGreaterThanOrEqual(DECIDED_MIN_SHARE_PLAYED);
      expect(st.adds_tested).toBe(2);
      expect(st.categories.map((c) => c.category)).toEqual(codes);
      expect(st.categories.find((c) => c.category === "OREB")).toMatchObject({ status: "decided", decided_for: "opponent", gap: -300 });
      // REB is OREB + DREB: also out of reach.
      expect(st.categories.find((c) => c.category === "REB")).toMatchObject({ status: "decided", decided_for: "opponent" });
      for (const c of st.categories) expect(["decided", "in_play", "swing"]).toContain(c.status);
    });
    test(`${format}: the streaming card lists OREB once and no pick names it`, () => {
      const card = m.streaming_card!;
      expect(card.decided!.map((d) => d.category)).toContain("OREB");
      expect(renderStreamingCard(card).split("OREB down 300").length - 1).toBe(1);
      for (const p of [...card.plan, ...card.alternatives]) for (const c of p.categories ?? []) expect(["OREB", "REB"]).not.toContain(c.name);
      for (const x of m.daily!.streaming!.moves) { expect(x.expected).toBeDefined(); expect("OREB" in x.expected!).toBe(false); }
    });
  }
  test("free agents with no OREB data: OREB is not tested, so it stays in play", () => {
    const st = run("h2h_one_win", false).category_status!;
    expect(st.categories.find((c) => c.category === "OREB")).toMatchObject({ status: "in_play" });
    expect(st.categories.find((c) => c.category === "OREB")!.reach_pct).toBeUndefined();
  });
  test("points leagues have no category status", () => {
    const m = (analyzeLeague({
      league: { teams: 12, roster_spots: 13, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5 } }, roster, as_of: day(5),
      matchup: { week_start: day(0), weeks: 200, opponent },
    }, build(true)) as AnyAnalyzeOutput).matchup!;
    expect(m.category_status).toBeUndefined();
  });
});
