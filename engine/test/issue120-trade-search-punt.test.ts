import { describe, expect, test } from "bun:test";
import { analyzeLeague, renderTradeCard, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { MIN_GAIN_CATEGORIES, NEAR_MISS_CATEGORIES } from "../src/analyze";
import { day, EARLY, LATE, mine, nm, other, ref, snapshot as base } from "./daily-moves.fixture";

/**
 * Issue #120: with a stated punt the trade search chose and ranked offers by the overall change, so most offers hurt the punt
 * build; it could not sell a named player; it was one-for-one only; and the card led with the overall number.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const PUNT = ["REB", "BLK", "FG%"];
const run = (trade: Record<string, unknown>) =>
  (analyzeLeague({ league: { teams: 14, roster_spots: 13, format: "h2h_each_category" }, as_of: "2026-11-25", roster: mine.map(ref),
    trade: { weeks: 600, lineup_slots: 10, search: true, top: 8, other_roster: other.map(ref), ...trade } } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;

describe("#120 a stated punt chooses and ranks the offers", () => {
  const t = run({ punt: PUNT });
  test("every offer gains the kept categories a real amount, best first; overall stays beside it", () => {
    expect(t.offers!.length).toBeGreaterThan(0);
    const fits = t.offers!.map((o) => o.you.each_punt_fit!.delta_categories);
    for (const f of fits) expect(f).toBeGreaterThanOrEqual(MIN_GAIN_CATEGORIES - 0.005);
    expect([...fits].sort((a, b) => b - a)).toEqual(fits);
    for (const o of t.offers!) expect(o.you.delta_categories).toBeDefined();
    expect(t.assumptions.join(" ")).toContain("offers are chosen and ranked by expected categories won over your kept categories");
  }, 60000);
  test("fair to them as before", () => {
    for (const o of t.offers!) {
      const cost = -(o.other_team.delta_categories ?? 0);
      if (cost > 1e-9) expect(cost).toBeLessThanOrEqual(NEAR_MISS_CATEGORIES + 1e-9);
    }
  });
  test("the card's offer numbers are the punt fit, overall beside each", () => {
    const c = t.card!;
    c.offers!.forEach((x, i) => {
      expect(x.delta_points).toBe(t.offers![i]!.you.each_punt_fit!.delta_categories);
      expect(x.overall_delta_points).toBe(t.offers![i]!.you.delta_categories!);
    });
    expect(c.punt_basis).toEqual({ punted: PUNT, kept: 6 });
    const html = renderTradeCard(c);
    expect(html).toContain("over your kept categories (punting REB, BLK, FG%)");
    expect(html).toContain(" · overall ");
  });
  test("without a punt, nothing changes: ranked by the overall change", () => {
    const t0 = run({});
    const ds = t0.offers!.map((o) => o.you.delta_categories!);
    expect([...ds].sort((a, b) => b - a)).toEqual(ds);
    expect(t0.card!.punt_basis).toBeUndefined();
    expect(t0.card!.offers!.every((x) => x.overall_delta_points === undefined)).toBe(true);
  }, 60000);
});

describe("#120 sell a named player", () => {
  const seller = nm(mine[0]!);
  const t = run({ give: [seller] });
  test("every offer gives him", () => {
    for (const o of [...(t.offers ?? []), ...(t.near_misses ?? [])]) expect(o.give.split(" + ")).toContain(seller);
    expect(t.assumptions.join(" ")).toContain(`Every offer gives at least one of ${seller}`);
  }, 60000);
  test("a name not on your roster stops the search", () => {
    expect(() => run({ give: [nm(other[0]!)] })).toThrow(/every give player must be on your roster/);
  });
});

describe("#120 packages", () => {
  const t1 = run({ punt: PUNT });
  const t = run({ punt: PUNT, max_players: 2 });
  test("at most two players a side, each package fair and gaining the kept categories", () => {
    for (const o of t.offers!) {
      expect(o.give.split(" + ").length).toBeLessThanOrEqual(2);
      expect(o.get.split(" + ").length).toBeLessThanOrEqual(2);
      expect(o.you.each_punt_fit!.delta_categories).toBeGreaterThanOrEqual(MIN_GAIN_CATEGORIES - 0.005);
    }
    expect(t.explain).not.toContain("one-for-one");
    expect(t.assumptions.join(" ")).toContain("swaps of up to 2 players a side");
  }, 120000);
  test("the best offer is at least as good as the best one-for-one", () => {
    expect(t.offers![0]!.you.each_punt_fit!.delta_categories).toBeGreaterThanOrEqual(t1.offers![0]!.you.each_punt_fit!.delta_categories - 0.02);
  });
});
