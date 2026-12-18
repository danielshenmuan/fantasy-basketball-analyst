import { describe, expect, test } from "bun:test";
import { buildTradeCard, renderTradeCard, signedPct, signedWins, wholePoints, type TradeCard } from "../src/card";
import type { TradeOutput, TradeSide } from "../src/analyze";

/** Issue #67: category effects as whole points of win chance; totals as category wins over the horizon. */
const side = (before: number, after: number, cats?: Record<string, number>): TradeSide => ({
  before_week_win_pct: 50, after_week_win_pct: 52, delta_points: 2,
  before_expected_categories: before, after_expected_categories: after, delta_categories: Math.round((after - before) * 100) / 100,
  ...(cats ? { categories_delta: cats } : {}),
} as TradeSide);
const weeks = (n: number) => Array.from({ length: n }, (_, i) => `2026-12-${String(7 + i).padStart(2, "0")}`);
const cats = { "FG%": -0.04, "FT%": 0.012, "3PM": -0.018, REB: 0.052, AST: 0.098, STL: 0.047, BLK: 0.053, TO: -0.108, PTS: 0 };
const trade = (): TradeOutput => ({
  mode: "evaluate", horizon: "rest_of_season", weeks_used: weeks(18), games_source: "schedule", schedule_incomplete: false, injury_notes: [],
  you: side(3.33, 3.42, cats), other_team: side(3.5, 3.47),
  next_weeks: { weeks_used: weeks(2), you: side(3.3, 3.32) }, names: [], assumptions: [],
} as unknown as TradeOutput);
const ORDER = ["FG%", "FT%", "3PM", "PTS", "REB", "AST", "STL", "BLK", "TO"];

describe("issue #67: trade card in an each-category league", () => {
  const card = buildTradeCard(trade(), { categoryOrder: ORDER, points: false, daily: false, each: true, nearWeeks: 2 });
  const html = renderTradeCard(card);
  // Issue #225: the rest-of-season headline is per week (the average matchup), no longer summed over the 18 matchups.
  test("a change of 0.09 a week over the rest of the season shows +0.09 category wins per week", () => {
    expect(card.headline!.category_wins).toBe(0.09);
    expect(card.headline!.matchups).toBe(18);
    expect(html).toContain("+0.09 category wins");
    expect(html).toContain("Per week, rest of season");
    expect(html).toContain("3.33 → 3.42 categories a week");
  });
  test("the next matchups (summed over them) and the other team per week in category wins", () => {
    expect(html).toContain("Next 2 matchups");
    expect(html).toContain("+0.04");
    expect(card.other_team!.category_wins).toBe(-0.03);
    expect(html).toContain("Other team <b>−0.03 category wins</b>");
  });
  test("category rows are whole points of win chance that add up to the weekly change ×100", () => {
    const rows = card.categories!;
    for (const r of rows) expect(Number.isInteger(r.delta_points)).toBe(true);
    expect(rows.reduce((t, r) => t + r.delta_points, 0)).toBe(9);
    expect(html).toContain(">+10%<");
    expect(html).toContain(">−11%<");
    expect(html).not.toContain("categories a week)");
  });
  test("a category with no change is hidden", () => {
    expect(card.categories!.find((r) => r.name === "PTS")!.delta_points).toBe(0);
    expect(html).not.toContain("<span>PTS</span>");
  });
});

describe("issue #67: helpers", () => {
  test("whole points keep the sum", () => {
    const d = { A: 0.034, B: 0.033, C: 0.033 };
    const w = wholePoints(d, 0.1);
    expect(Object.values(w).reduce((t, x) => t + x, 0)).toBe(10);
    const n = wholePoints({ A: -0.026, B: -0.026, C: 0.002 }, -0.05);
    expect(n.A! + n.B! + n.C!).toBe(-5);
    expect(n.C).toBe(0);
  });
  test("formats", () => {
    expect(signedPct(5.4)).toBe("+5%");
    expect(signedPct(-11)).toBe("−11%");
    expect(signedWins(1.62)).toBe("+1.6");
    expect(signedWins(0.04)).toBe("+0.04");
    expect(signedWins(-0.54)).toBe("−0.5");
    expect(signedWins(0.001)).toBe("0.0");
  });
});

describe("issue #67: one-win leagues keep points of week win chance, category rows in whole points", () => {
  const o = trade();
  o.you!.categories_delta_points = { REB: 4.6, AST: -2.2, PTS: 0.3 };
  const card: TradeCard = buildTradeCard(o, { categoryOrder: ORDER, points: false, daily: false, nearWeeks: 2 });
  const html = renderTradeCard(card);
  test("headline in points, rows in whole %", () => {
    expect(html).toContain("+2.0 points");
    expect(html).toContain(">+5%<");
    expect(html).toContain(">−2%<");
    expect(html).not.toContain("<span>PTS</span>");
  });
});
