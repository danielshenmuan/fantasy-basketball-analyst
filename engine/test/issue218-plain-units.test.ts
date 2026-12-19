import { describe, expect, test } from "bun:test";
import { analyze, analyzeLeague, renderStreamingCard, renderTradeCard, type AnalyzeInput, type Snapshot } from "../src";
import { renderWaiverCard } from "../src/card-waiver";
import { esc } from "../src/card";
import type { TradeOutput } from "../src/analyze";
import { day, EARLY, LATE, mine, other, free, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/** Issue #218: streaming and trade cards show each category's chance to win before → after, and every number has a unit. */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
/** A coloured (up/down) signed number with nothing after it but a tag end: a bare decimal on the card. */
const BARE = /class="[^"]*fa-(up|down)[^"]*">[+−]\d+(\.\d+)?<\/(b|span|div)>/;

describe("issue #218: trade card", () => {
  const o = (analyzeLeague({ league: { teams: 14, roster_spots: 13 }, roster: mine.map(ref), trade: { weeks: 600, lineup_slots: 10, give: [ref(starters[0]!)], get: [ref(lateBench[3]!)], other_roster: [...other.map(ref), ref(lateBench[3]!)] } } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
  test("the engine gives each category's win chance before and after; the card rows carry them", () => {
    const pct = o.you!.categories_pct!;
    expect(Object.keys(pct).length).toBe(9);
    for (const r of o.card!.categories!) expect(r.pct).toEqual(pct[r.name]!);
    // The change the bars show is the same move as before → after (whole percent, rounding apart).
    for (const r of o.card!.categories!) expect(Math.abs(r.pct![1] - r.pct![0] - r.delta_points)).toBeLessThanOrEqual(1);
  });
  test("the card shows 'FT% … 48% → 61%' and no bare decimal", () => {
    const html = renderTradeCard(o.card!);
    expect(html).toContain("Chance to win each category, before → after");
    const r = o.card!.categories!.find((x) => Math.round(x.delta_points) !== 0)!;
    expect(html).toContain(`${r.pct![0]}% → ${r.pct![1]}%`);
    expect(html).toContain("points of win chance");
    expect(html).not.toMatch(BARE);
  });
});

describe("issue #218: streaming card", () => {
  const m = analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily" }, roster: mine.map(ref), as_of: day(0), matchup: { weeks: 300, lineup_slots: 10, opponent: other.map(ref), daily: { stream: { candidates: free.map(ref), adds_left: 3 } } } } as never, base).matchup!;
  test("each pick's categories carry before → after from the engine, and the card shows them with units", () => {
    const c = m.streaming_card!;
    const moves = m.daily!.streaming!.moves;
    const withCats = [...c.plan.flatMap((p) => p.categories ?? []), ...c.alternatives.flatMap((a) => a.categories ?? [])];
    expect(withCats.length).toBeGreaterThan(0);
    for (const x of withCats) expect(x.pct).toBeDefined();
    for (const a of c.alternatives) for (const x of a.categories ?? []) expect(x.pct).toEqual(moves.find((mv) => mv.add === a.add && mv.drop === a.drop)!.categories_pct![x.name]!);
    const html = renderStreamingCard(c);
    expect(html).toContain(`${withCats[0]!.pct![0]}% → ${withCats[0]!.pct![1]}%`);
    expect(html).not.toMatch(BARE);
  }, 60000);
});

describe("issue #218: waiver card (no live matchup)", () => {
  const w = analyze({ league: { teams: 12, roster_spots: 13 }, roster: mine.map(ref), as_of: day(0), waiver: { candidates: free.map(ref), horizon_weeks: 1, weeks: 300, lineup_slots: 10 } } as never, base).waiver!;
  test("each move has its categories' before → after, and the card rows show them", () => {
    expect(Object.keys(w.moves[0]!.categories_pct!).length).toBe(9);
    const rows = w.card!.rows.filter((r) => r.categories?.length);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) for (const x of r.categories!) expect(x.pct).toEqual(w.moves.find((m) => m.add === r.add && m.drop === r.drop)!.categories_pct![x.name]!);
    const html = renderWaiverCard(w.card!);
    const x = rows[0]!.categories![0]!;
    expect(html).toContain(`${esc(x.name)} <b class="${x.delta_points > 0 ? "fa-up" : "fa-down"}">${x.pct![0]}% → ${x.pct![1]}%</b>`);
    expect(html).not.toMatch(BARE);
  }, 60000);
});
