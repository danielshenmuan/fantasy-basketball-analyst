import { describe, expect, test } from "bun:test";
import { analyzeLeague } from "../src";
import type { WaiverOutput } from "../src/analyze";
import { day, free, lateBench, mine, ref, snapshot } from "./daily-moves.fixture";

// ANA-258: with an open roster spot and adds left, a pickup goes into the open spot with nobody dropped.
describe("ANA-258: an open roster spot takes a plain add", () => {
  // Two players on IL, 12 active against 13 spots: one real open spot (as in the #72 tests).
  const ilP = [lateBench[0]!, lateBench[1]!].map((i) => ({ name: ref(i).name, status: "IL" as const, injury: "OUT" }));
  const lg = { teams: 12, roster_spots: 13, format: "h2h_each_category" as const, lineup_lock: "daily" as const, il_slots: 2, il_eligible_statuses: ["OUT"] };
  const run = (roster: { name: string; status?: "IL"; injury?: string }[], adds_left?: number) =>
    (analyzeLeague({ league: lg, roster, as_of: day(0), waiver: { candidates: free.map(ref), horizon_weeks: 2, weeks: 300, lineup_slots: 10, top: 20, ...(adds_left !== undefined ? { adds_left } : {}) } } as never, snapshot) as { waiver: WaiverOutput }).waiver;

  test("one open spot, 2 adds left: the ranked picks drop nobody", () => {
    const w = run([...mine.slice(0, 12).map(ref), ...ilP], 2);
    expect(w.open_spots).toBe(1);
    expect(w.moves.length).toBeGreaterThan(0);
    expect(w.moves.some((m) => m.drop === null)).toBe(true);
    expect(w.moves.every((m) => m.drop === null)).toBe(true);
  }, 120000);

  test("the group of adds fills the open spot first, and only a later add drops", () => {
    const w = run([...mine.slice(0, 12).map(ref), ...ilP], 2);
    const g = w.best_use_of_adds!;
    expect(g.moves.length).toBeGreaterThan(0);
    expect(g.moves[0]!.drop).toBeNull();
    expect(g.moves.filter((m) => m.drop === null).length).toBe(1);
  }, 120000);

  test("a full roster still pairs every add with a drop", () => {
    const w = run([...mine.map(ref), ...ilP], 2);
    expect(w.open_spots).toBe(0);
    expect(w.moves.every((m) => m.drop !== null)).toBe(true);
  }, 120000);
});
