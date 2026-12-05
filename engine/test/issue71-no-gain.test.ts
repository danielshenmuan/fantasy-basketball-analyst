import { describe, expect, test } from "bun:test";
import { analyze } from "../src";
import { snapshot, mine, free, ref, nm, day, lateBench } from "./daily-moves.fixture";

/**
 * Issue #71: in a daily-lock league the waiver tool called real pickups "no-gain-from-add". The drop-only reference (the drop
 * with nobody added) let the roster-size rule fill the freed spot with a replacement-level player, so what the add contributes
 * was measured against a free replacement player. A full roster with IL players, each-category scoring.
 */
const il = [lateBench[0]!, lateBench[1]!].map((i) => ({ name: nm(i), status: "IL" as const, injury: "OUT" }));
const lg = (spots: number) => ({ teams: 12, roster_spots: spots, format: "h2h_each_category", lineup_lock: "daily", il_slots: 2, il_eligible_statuses: ["OUT"] });
type R = { name: string; status?: "IL"; injury?: string };
const waiver = (spots: number, roster: R[], candidates: R[]) =>
  analyze({ league: lg(spots), roster, as_of: day(0), waiver: { candidates, horizon_weeks: 2, weeks: 300, lineup_slots: 10, top: 20 } } as never, snapshot).waiver!;
const roster: R[] = [...mine.map(ref), ...il];

describe("issue #71: a roster swap with a positive gain is never listed as no-gain-from-add", () => {
  // `roster_spots` is the non-IL count, as the league card has it (issue #72): this roster has no open spot.
  for (const spots of [13]) {
    test(`${spots} roster spots: every no-gain candidate's swap really gains nothing; every move's gain is the swap's`, () => {
      const w = waiver(spots, roster, free.map(ref));
      const swapGain = (add: string, drop: string) =>
        waiver(spots, roster.map((r) => (r.name === drop ? { name: add } : r)), [free.map(ref).find((c) => c.name !== add)!]).baseline_expected_categories! - w.baseline_expected_categories!;
      for (const u of w.not_ranked.filter((x) => x.reason === "no-gain-from-add" && x.would_replace))
        expect(swapGain(u.add, u.would_replace!)).toBeLessThanOrEqual(0);
      for (const m of w.moves.filter((x) => x.drop).slice(0, 3))
        expect(Math.abs(swapGain(m.add, m.drop!) - m.delta_categories!)).toBeLessThanOrEqual(0.011);
    }, 120000);
  }
  test("the repro shape (13 active, 2 IL), before 9 of 14 candidates were no-gain; roster_spots is the non-IL count, as the league card has it", () => {
    const w = waiver(13, roster, free.map(ref));
    expect(w.open_spots).toBe(0);
    expect(w.not_ranked.filter((x) => x.reason === "no-gain-from-add").length).toBeLessThanOrEqual(1);
    expect(w.moves.length).toBeGreaterThanOrEqual(8);
    expect(w.moves.find((m) => m.add === "Collin Sexton")!.delta_categories!).toBeGreaterThan(0);
  }, 120000);
});
