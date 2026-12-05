import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { ilEligible } from "../src/ilroom";
import { day, EARLY, LATE, mine, nm, other, ref, snapshot as base, starters, lateBench, fixture } from "./daily-moves.fixture";

/** Issue #84: the IL check reads the skills' generic tags (OUT, DTD, GTD) against the host's eligible list (Yahoo: O, INJ, OFS, D, Q...). */
const YAHOO = ["INJ", "O", "OFS", "Q", "D", "P"];

describe("#84 ilEligible", () => {
  test("generic and host spellings match in both directions; the rest does not", () => {
    expect(ilEligible("OUT", YAHOO)).toBe(true);
    expect(ilEligible("O", ["OUT"])).toBe(true);
    expect(ilEligible("INJ", ["OUT"])).toBe(true);
    expect(ilEligible("Out for season", ["OFS"])).toBe(true);
    expect(ilEligible("GTD", YAHOO)).toBe(true);
    expect(ilEligible("DTD", ["Q"])).toBe(true);
    expect(ilEligible("Q", ["GTD"])).toBe(true);
    expect(ilEligible("GTD", ["O", "INJ"])).toBe(false);
    expect(ilEligible("OUT", ["D", "Q"])).toBe(false);
    expect(ilEligible(undefined, YAHOO)).toBe(false);
    expect(ilEligible("OUT", undefined)).toBe(false);
  });
});

const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const used = new Set([...mine, ...other, ...lateBench]);
const proxy = (i: number) => { const a = fixture[i]!.averages; return a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk; };
const free = fixture.map((_, i) => i).filter((i) => !used.has(i)).sort((a, b) => proxy(b) - proxy(a));
const roster = [...mine.map(ref), { name: nm(free[1]!), status: "IL" as const, injury: "OFS" }, { name: nm(free[2]!), status: "IL" as const, injury: "OFS" }];
const league = { teams: 14, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const, il_slots: 2, il_eligible_statuses: YAHOO };
const getP = { name: nm(free[0]!), injury: "OUT" };

describe("#84 outlook move with a Yahoo eligible list", () => {
  test("injury OUT and a full IL: il_full is set, as in the trade", () => {
    const o = analyzeLeague({
      league, as_of: "2026-11-25", roster, seed: 1,
      outlook: { record: { wins: 36, losses: 36 }, remaining: ["2026-11-30", "2026-12-07", "2026-12-14"].map((week_start) => ({ week_start })), playoffs: { teams: 4, first_week: "2026-12-21" }, weeks: 100, runs: 300,
        move: { give: [nm(starters[9]!)], get: [getP] } },
    } as AnalyzeInput, snapshot).outlook!;
    expect(o.move!.il_full).toEqual([nm(free[0]!)]);
    const t = (analyzeLeague({ league, as_of: "2026-11-25", roster, trade: { weeks: 200, horizon: "weeks", give: [ref(starters[9]!)], get: [getP], other_roster: [...other.map(ref), getP] } } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
    expect(t.il_full).toEqual({ you: [nm(free[0]!)] });
  }, 60000);
});
