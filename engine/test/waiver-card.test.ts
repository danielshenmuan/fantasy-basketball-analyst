import { describe, expect, test } from "bun:test";
import { analyzeLeague, buildWaiverCard, renderWaiverCard, CATEGORIES, type AnalyzeInput } from "../src";
import type { WaiverOutput } from "../src/analyze";
import { free, mine, ref, snapshot, sweetener } from "./daily-moves.fixture";

/** The waiver card reads the waiver output and recomputes nothing: every number on it is a number the output already holds. */
const W = 1000;
const league = { teams: 14, roster_spots: 13 };
const cands = [...free, sweetener].map(ref);
const run = (lg: AnalyzeInput["league"], waiver: Partial<NonNullable<AnalyzeInput["waiver"]>>, extra: Partial<AnalyzeInput> = {}) =>
  (analyzeLeague({ league: lg, roster: mine.map(ref), waiver: { weeks: W, lineup_slots: 10, candidates: cands, top: 8, ...waiver }, ...extra } as AnalyzeInput, snapshot) as { waiver: WaiverOutput }).waiver;
const FOOTER = ["simulat", "snapshot", "generated", "seed", "source", "measured", "fantasy value", "value"];

function rowsMatchOutput(o: WaiverOutput) {
  const c = o.card!;
  expect(c.rows.length).toBe(Math.min(6, o.moves.length));
  c.rows.forEach((r, i) => {
    const m = o.moves[i]!;
    expect(r.add).toBe(m.add);
    expect(r.drop).toBe(m.drop);
    expect(r.delta_points).toBe(m.delta_points);
    expect(r.games).toBe(m.add_games!);
  });
}

describe("waiver card: nine categories, stated punt", () => {
  const o = run(league, { punt: ["FT%"] }, { team_name: "Glass Cleaners" });
  const c = o.card!;
  test("header: team name, format pill, the horizon the output uses", () => {
    expect(c.kind).toBe("waiver");
    expect(c.header).toEqual({ team: "Glass Cleaners", format: "9 categories", horizon: "next 2 weeks" });
    expect(o.weeks_used.length).toBe(2);
    expect(c.games_label).toBe("games this week");
  });
  test("rows are the engine's moves in its order, with their own numbers", () => {
    expect(o.moves.length).toBeGreaterThan(0);
    rowsMatchOutput(o);
  });
  test("each row's categories are the one or two the move changes most, punted ones left out", () => {
    for (const [i, r] of c.rows.entries()) {
      const d = o.moves[i]!.categories_delta_points!;
      const sizes = Object.entries(d).filter(([k]) => k !== "FT%").map(([, v]) => Math.abs(v)).sort((a, b) => b - a);
      expect(r.categories!.length).toBeGreaterThanOrEqual(1);
      expect(r.categories!.length).toBeLessThanOrEqual(2);
      expect(Math.abs(r.categories![0]!.delta_points)).toBe(sizes[0]!);
      for (const k of r.categories!) {
        expect(k.name).not.toBe("FT%");
        expect(k.delta_points).toBe(d[k.name]!);
      }
      expect(r.expected_points_delta).toBeUndefined();
    }
  });
  test("punt fit beside the overall numbers", () => {
    expect(c.baseline).toEqual({ week_win_pct: o.baseline_week_win_pct, punt: { punted: ["FT%"], week_win_pct: o.punt_fit!.baseline_week_win_pct } });
    c.rows.forEach((r, i) => expect(r.punt_delta_points).toBe(o.moves[i]!.punt_fit!.delta_points));
    expect(renderWaiverCard(c)).toContain("With your stated punt");
  });
  test("the left-out line counts the candidates whose best move adds nothing", () => {
    const n = o.not_ranked.filter((u) => u.reason === "no-gain-from-add").length;
    expect(n).toBeGreaterThan(0);
    expect(c.left_out).toBe(`Left out: ${n} candidate${n === 1 ? "" : "s"} whose best move adds nothing to your week win chance.`);
  });
  test("no method notes and no Fantasy Value, in the object or the HTML", () => {
    const all = (JSON.stringify(c) + renderWaiverCard(c)).toLowerCase();
    for (const w of FOOTER) expect(all).not.toContain(w);
  });
  test("the HTML uses only CSS variables for colour: no gradients, no shadows, two weights", () => {
    const html = renderWaiverCard(c);
    expect(html).not.toMatch(/gradient|shadow/);
    const weights = new Set([...html.matchAll(/font-weight:(\d+)/g)].map((m) => m[1]));
    expect([...weights].sort()).toEqual(["400", "500"]);
  });
});

describe("waiver card: points league", () => {
  const o = run({ ...league, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 } }, {});
  const c = o.card!;
  test("format pill says points; each row has the change in expected week points, no categories", () => {
    expect(c.header.format).toBe("points");
    rowsMatchOutput(o);
    c.rows.forEach((r, i) => {
      expect(r.expected_points_delta).toBe(o.moves[i]!.expected_week_points_delta!);
      expect(r.categories).toBeUndefined();
    });
    expect(renderWaiverCard(c)).toContain("Expected week points");
    expect(c.baseline.punt).toBeUndefined();
  });
});

describe("waiver card: daily-lock league", () => {
  const o = run({ ...league, lineup_lock: "daily" }, {});
  const c = o.card!;
  test("the daily numbers the output headlines, at most six rows, the rest counted", () => {
    expect(c.header.format).toBe("9 categories, daily lineups");
    rowsMatchOutput(o);
    expect(c.rows.length).toBeLessThanOrEqual(6);
    const below = o.not_ranked.filter((u) => u.reason === "below-top").length;
    expect(c.more).toBe(o.moves.length - c.rows.length + below);
    if (c.more) expect(renderWaiverCard(c)).toContain(`${c.more} more pickup`);
  });
});

/** A waiver output with nothing measured, for the shapes a league run rarely produces. */
const bare = (over: Partial<WaiverOutput>): WaiverOutput => ({
  weeks_used: ["2026-11-23"], games_source: "schedule", baseline_week_win_pct: 41, moves: [], not_ranked: [], il_moves: [], open_spots: 0,
  injury_notes: [], schedule_incomplete: false, names: [], assumptions: [], ...over,
});
const ctx = { categoryOrder: [...CATEGORIES], points: false, daily: false, periodWeeks: [1] };

describe("waiver card: no pickup helps", () => {
  test("one week: the sentence, no list, and how many were left out and why", () => {
    const nr = (reason: "no-gain-from-add" | "breaks-slot" | "bench-only") => ({ add: "X", reason, label: "not counted by this model" as const, lineup_slots: 10, explanation: "" });
    const c = buildWaiverCard(bare({ not_ranked: [nr("no-gain-from-add"), nr("no-gain-from-add"), nr("breaks-slot"), nr("bench-only")] }), ctx);
    expect(c.none).toBe("No pickup raises your win chance this week.");
    expect(c.left_out).toBe("Left out: 2 candidates whose best move adds nothing to your week win chance; 1 candidate for whom every drop would leave a required lineup slot empty.");
    const html = renderWaiverCard(c);
    expect(html).toContain("No pickup raises your win chance this week.");
    expect(html).not.toContain(`class="fa-wrow"`);
  });
});

describe("waiver card: labels", () => {
  test("a two-week matchup period is 'this matchup period' and games are 'games this period'", () => {
    const c = buildWaiverCard(bare({}), { ...ctx, periodWeeks: [2] });
    expect(c.header.horizon).toBe("this matchup period");
    expect(c.games_label).toBe("games this period");
    expect(c.none).toBe("No pickup raises your win chance this matchup period.");
  });
  test("an open roster spot reads as such; no games shown without a schedule; an unfinished schedule is noted", () => {
    const move = { add: "A", drop: null, week_win_pct: 50, delta_points: 3.1, drop_only_points: 0, add_effect_points: 3.1, add_confidence: "high" as const, add_games_basis: 40, add_games: 4, categories_delta_points: { PTS: 5, REB: 0.4, AST: -2 } };
    const c = buildWaiverCard(bare({ moves: [move], games_source: "assumed", schedule_incomplete: true }), { ...ctx, teamName: "T", leftOut: ["Not read: Bob."] });
    expect(c.rows[0]!.games).toBeUndefined();
    expect(c.rows[0]!.categories).toEqual([{ name: "PTS", delta_points: 5 }, { name: "AST", delta_points: -2 }]);
    expect(c.notes).toEqual(["Not read: Bob.", "The NBA schedule for these weeks still has games with a team to be announced, so some game counts may be low."]);
    expect(renderWaiverCard(c)).toContain("open roster spot");
  });
  test("a second category under one point is left off", () => {
    const move = { add: "A", drop: "B", week_win_pct: 50, delta_points: 3.1, drop_only_points: 0, add_effect_points: 3.1, add_confidence: "high" as const, add_games_basis: 40, add_games: 3, categories_delta_points: { PTS: 5, REB: 0.4 } };
    expect(buildWaiverCard(bare({ moves: [move] }), ctx).rows[0]!.categories).toEqual([{ name: "PTS", delta_points: 5 }]);
  });
  test("names are escaped", () => {
    const move = { add: "<b>x</b>", drop: "D'Angelo", week_win_pct: 50, delta_points: 1, drop_only_points: 0, add_effect_points: 1, add_confidence: "high" as const, add_games_basis: 40, add_games: 3, categories_delta_points: { PTS: 1 } };
    const html = renderWaiverCard(buildWaiverCard(bare({ moves: [move] }), ctx));
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("D&#39;Angelo");
  });
});
