import { describe, expect, test } from "bun:test";
import { analyzeLeague, renderTradeCard, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { MIN_GAIN_CATEGORIES, MIN_GAIN_POINTS, NEAR_MISS_CATEGORIES, NEAR_MISS_POINTS, searchExplain } from "../src/analyze";
import { swapFair, swapGains } from "../src/moves";
import { esc } from "../src/card";
import { day, EARLY, LATE, mine, other, ref, snapshot as base } from "./daily-moves.fixture";

/**
 * Issue #106: the trade search listed a swap gaining the user 0.00 as its only offer and hid better swaps (+0.07 a week)
 * because they cost the other team 0.04. An offer must gain a real amount; a swap costing them a little, and less than
 * it gains you, is an offer too, labelled with their change.
 */
type Kind = "offer" | "too_small" | "near_miss";
const kind = (dm: number, dt: number, each: boolean): Kind => {
  const minGain = each ? MIN_GAIN_CATEGORIES : MIN_GAIN_POINTS / 100, tol = each ? NEAR_MISS_CATEGORIES : NEAR_MISS_POINTS / 100;
  if (!swapGains(dm, minGain)) return "too_small";
  return swapFair(dm, dt, 0, tol) ? "offer" : "near_miss";
};

describe("#106 the repro's swaps (each-category, expected categories won a week)", () => {
  test("Herbert Jones → Khaman Maluach (0.00 for you, +0.03 them) gains too little to propose", () => expect(kind(0.004, 0.03, true)).toBe("too_small"));
  test("Jalen Green → Peyton Watson (+0.07 you, −0.04 them) is an offer", () => expect(kind(0.07, -0.04, true)).toBe("offer"));
  test("Jalen Green → Brook Lopez (+0.04 you, −0.02 them) is an offer", () => expect(kind(0.04, -0.02, true)).toBe("offer"));
  test("Toumani Camara → Cedric Coward (+0.02 you, −0.05 them) costs them more than it gains you: a near-miss", () => expect(kind(0.02, -0.05, true)).toBe("near_miss"));
  test("second repro: +0.08 you, −0.04 them is an offer, so neither search ends with a 0.00 swap or 'no swap found'", () => {
    expect(kind(0.08, -0.04, true)).toBe("offer");
    expect(kind(0.003, 0.01, true)).toBe("too_small");
  });
  test("a swap that helps both and gains enough is an offer, whatever it does for them", () => expect(kind(0.03, 0.2, true)).toBe("offer"));
  test("a cost past the tolerance is never an offer, however much it gains you", () => expect(kind(0.5, -0.06, true)).toBe("near_miss"));
});

describe("#106 the same rule in week-win-chance leagues (categories and points)", () => {
  test("+0.8 points of week win chance is under 1 point: too small", () => expect(kind(0.008, 0.01, false)).toBe("too_small"));
  test("+3 points for you, −1.5 for them: an offer", () => expect(kind(0.03, -0.015, false)).toBe("offer"));
  test("+1.5 points for you, −1.8 for them: a near-miss", () => expect(kind(0.015, -0.018, false)).toBe("near_miss"));
  test("−2.5 for them is past the tolerance", () => expect(kind(0.1, -0.025, false)).toBe("near_miss"));
});

describe("#106 explain says why", () => {
  const s = { pairs: 169, slotBlocked: 0, helpYou: 96, tooSmall: 40, helpBoth: 1, costThem: 3, rescored: 4, held: 4, nearMisses: [] };
  test("each-category wording", () => {
    expect(searchExplain(s, 4, 5, true)).toBe("169 one-for-one swaps were scored. 96 raise your expected categories won; 40 of those do so by less than 0.02 categories a week, too little to propose. Of the other 56, only 1 leaves the other team at least as well off, and 3 more cost them a little, less than they gain you (at most 0.05 categories a week), so they are offers too. So 4 offers are listed, not the 5 asked for.");
  });
  test("week win chance wording", () => {
    expect(searchExplain({ ...s, costThem: 0, held: 1, rescored: 1 }, 1, 5)).toBe("169 one-for-one swaps were scored. 96 raise your week win chance; 40 of those do so by less than 1 point, too little to propose. Of the other 56, only 1 leaves the other team at least as well off. So 1 offer is listed, not the 5 asked for.");
  });
  test("none rather than 'only 0' when every swap lowers theirs (PR 111 review)", () => {
    const e = searchExplain({ ...s, helpYou: 97, tooSmall: 4, helpBoth: 0, costThem: 3, rescored: 3, held: 3 }, 3, 5);
    expect(e).toContain("Of the other 93, none leaves the other team at least as well off, but 3 cost them a little, less than they gain you");
    expect(e).not.toContain("only 0");
    expect(searchExplain({ ...s, tooSmall: 0, helpBoth: 0, costThem: 0, rescored: 0, held: 0 }, 0, 5)).toContain("96 raise your week win chance; every one leaves the other team worse off. So no one-for-one swap with this team helps both sides right now");
  });
  test("all too small", () => {
    expect(searchExplain({ ...s, helpYou: 2, tooSmall: 2, helpBoth: 0, costThem: 0, rescored: 0, held: 0 }, 0, 5)).toBe("169 one-for-one swaps were scored. 2 raise your week win chance; all do so by less than 1 point, too little to propose. So no one-for-one swap with this team helps both sides right now.");
  });
});

// Whole searches on the synthetic league of #40/#52: categories, points and each-category.
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const SCORING = { PTS: 1, REB: 1.2, AST: 1.5, STL: 3, BLK: 3, TO: -1 };
const run = (league: Record<string, unknown>, top = 8) =>
  (analyzeLeague({ league: { teams: 14, roster_spots: 13, ...league }, as_of: "2026-11-25", roster: mine.map(ref), trade: { weeks: 600, lineup_slots: 10, search: true, top, other_roster: other.map(ref) } } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;

for (const [name, league, each] of [["categories", {}, false], ["points", { scoring: SCORING }, false], ["each-category", { format: "h2h_each_category" }, true]] as const) {
  describe(`#106 search, ${name} league`, () => {
    const t = run(league);
    const D = (x: { delta_points: number; delta_categories?: number }) => (each ? x.delta_categories! : x.delta_points / 100);
    const minGain = each ? MIN_GAIN_CATEGORIES : MIN_GAIN_POINTS / 100, tol = each ? NEAR_MISS_CATEGORIES : NEAR_MISS_POINTS / 100;
    test("every offer gains you a real amount and is fair to them", () => {
      expect(t.offers!.length).toBeGreaterThan(0);
      for (const o of t.offers!) {
        expect(D(o.you)).toBeGreaterThanOrEqual(minGain - 1e-9);
        const cost = -D(o.other_team);
        if (cost > 1e-9) { expect(cost).toBeLessThanOrEqual(tol + 1e-9); expect(cost).toBeLessThan(D(o.you)); }
      }
    }, 60000);
    test("best for you first", () => {
      const ds = t.offers!.map((o) => D(o.you));
      expect([...ds].sort((a, b) => b - a)).toEqual(ds);
    });
    test("a near-miss costs them as much as or more than it gains you", () => {
      for (const x of (t.near_misses ?? []).filter((n) => !n.reason)) expect(-D(x.other_team)).toBeGreaterThanOrEqual(D(x.you) - 1e-9);
    });
    test("the card labels what an offer costs them", () => {
      const c = t.card!;
      c.offers!.forEach((x, i) => {
        const o = t.offers![i]!;
        const d = each ? o.other_team.delta_categories! : o.other_team.delta_points;
        if (d < 0) expect(x.other_delta_points).toBe(d); else expect(x.other_delta_points).toBeUndefined();
      });
      const html = renderTradeCard(c);
      for (const x of c.offers!) if (x.other_delta_points !== undefined) expect(html).toContain(`${esc(x.give)} → ${esc(x.get)}<span class="fa-label"> · costs them `);
    });
    test("a short list says why in one card line, without field names", () => {
      if (t.offers!.length >= 8) return;
      const line = t.card!.notes.find((n) => n.includes("one-for-one swaps were scored"));
      expect(line).toBeDefined();
      expect(line).not.toContain("`");
      for (const x of (t.near_misses ?? []).filter((n) => !n.reason)) expect(t.card!.notes.some((n) => n.startsWith(`Near-miss, not offered: ${x.give} → ${x.get} (you `))).toBe(true);
    });
  });
}
