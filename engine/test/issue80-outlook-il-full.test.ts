import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import { renderOutlookCard } from "../src/card-outlook";
import type { TradeOutput } from "../src/analyze";
import { day, EARLY, LATE, mine, nm, other, ref, snapshot as base, starters, lateBench, fixture } from "./daily-moves.fixture";

/** Issue #80: the outlook's move flags a received OUT player when your IL is full, as the trade does (#69), on the card too. */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const used = new Set([...mine, ...other, ...lateBench]);
const proxy = (i: number) => { const a = fixture[i]!.averages; return a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk; };
const free = fixture.map((_, i) => i).filter((i) => !used.has(i)).sort((a, b) => proxy(b) - proxy(a));
const roster = [...mine.map(ref), { name: nm(free[1]!), status: "IL" as const, injury: "Out for season" }, { name: nm(free[2]!), status: "IL" as const, injury: "Out for season" }];
const league = (il_slots: number) => ({ teams: 14, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const, il_slots, il_eligible_statuses: ["OUT"] });
const getP = { name: nm(free[0]!), injury: "OUT" };
const outlook = (il_slots: number) => analyzeLeague({
  league: league(il_slots), as_of: "2026-11-25", roster, seed: 1,
  outlook: { record: { wins: 36, losses: 36 }, remaining: ["2026-11-30", "2026-12-07", "2026-12-14"].map((week_start) => ({ week_start })), playoffs: { teams: 4, first_week: "2026-12-21" }, weeks: 100, runs: 300,
    move: { give: [nm(starters[9]!)], get: [getP] } },
} as AnalyzeInput, snapshot).outlook!;

describe("#80 outlook move: IL full", () => {
  const full = outlook(2), room = outlook(3);
  test("a full IL and an OUT player received: il_full, the trade's note, on the card's move block", () => {
    expect(full.move!.il_full).toEqual([nm(free[0]!)]);
    expect(full.assumptions.some((a) => a.startsWith(`IL full: you'd need to free a spot for ${nm(free[0]!)}.`))).toBe(true);
    expect(full.card!.move!.il_full).toBe(`IL full: you'd need to free a spot for ${nm(free[0]!)}.`);
    const html = renderOutlookCard(full.card!);
    expect(html.indexOf(`IL full: you&#39;d need to free a spot for ${nm(free[0]!)}.`)).toBeGreaterThan(html.indexOf("With the move"));
  }, 60000);
  test("an open IL slot: no il_full", () => {
    expect(room.move!.il_full).toBeUndefined();
    expect(room.card!.move!.il_full).toBeUndefined();
    expect(renderOutlookCard(room.card!)).not.toContain("IL full");
  }, 60000);
  test("the same move through the trade flags the same player, with the same line on its card", () => {
    const t = (analyzeLeague({ league: league(2), as_of: "2026-11-25", roster, trade: { weeks: 200, horizon: "weeks", give: [ref(starters[9]!)], get: [getP], other_roster: [...other.map(ref), getP] } } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
    expect(t.il_full).toEqual({ you: full.move!.il_full });
    expect(t.card!.notes).toContain(full.card!.move!.il_full!);
  }, 60000);
});
