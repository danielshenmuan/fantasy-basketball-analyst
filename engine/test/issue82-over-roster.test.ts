import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput } from "../src";
import type { AnalyzeOutput, WaiverOutput } from "../src/analyze";
import { renderWaiverCard } from "../src/card-waiver";
import { day, earlyBench, free, lateBench, mine, nm, other, ref, snapshot } from "./daily-moves.fixture";

/**
 * Issue #82: a player back from IL with a full roster. 13 active (ten early-team starters, three early-team bench players who never
 * get a counted slot) plus one IL player whose status is no longer IL-eligible: 14 active for 13 spots.
 */
const lg = { teams: 12, roster_spots: 13, format: "h2h_each_category" as const, lineup_lock: "daily" as const, il_slots: 2, il_eligible_statuses: ["OUT"] };
const back = { name: nm(lateBench[4]!), status: "IL" as const, injury: "GTD" };
const run = (roster: object[], extra: object = {}) =>
  analyzeLeague({ league: lg, roster, as_of: day(0), waiver: { candidates: free.slice(0, 6).map(ref), horizon_weeks: 2, weeks: 300, lineup_slots: 10 }, ...extra } as unknown as AnalyzeInput, snapshot) as AnalyzeOutput;

describe("issue #82: more active players than roster spots", () => {
  const over = run([...mine.map(ref), back], { matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent: other.map(ref), daily: {} } });
  const w = over.waiver as WaiverOutput;
  const line = `14 players for 13 spots: drop 1 to activate ${back.name}.`;

  test("14 active / 13 spots: the forced drop leads the waiver, cheapest first", () => {
    expect(w.forced_drop?.line).toBe(line);
    expect(w.forced_drop?.activate).toEqual([back.name]);
    // The early-team bench never gets a counted slot: one of them is the cheapest drop, and the options are cheapest first.
    const benchNames = earlyBench.map(nm);
    const cost = w.forced_drop!.options.map((o) => o.delta_categories!);
    // A bench player is among the cheapest (on Fantasy Value a starter can tie at 0, issue #127).
    expect(w.forced_drop!.options.some((o) => benchNames.includes(o.drop) && o.delta_categories === cost[0])).toBe(true);
    expect(cost).toEqual([...cost].sort((a, b) => b - a));
    expect(w.forced_drop!.options[0]!.drop).toBe(w.forced_drop!.dropped[0]!);
    expect(w.card!.forced?.line).toBe(line);
    expect(renderWaiverCard(w.card!).indexOf(line)).toBeLessThan(renderWaiverCard(w.card!).indexOf("categories a week"));
  }, 120000);

  test("further moves are scored on the legal roster: never the forced drop again", () => {
    expect(w.moves.every((m) => m.drop !== w.forced_drop!.dropped[0])).toBe(true);
    expect(w.open_spots).toBe(0);
  }, 120000);

  test("one line on the team check and the daily matchup cards", () => {
    expect(over.warnings).toContain(`WARNING: ${line}`);
    expect(over.team_card!.notes).toContain(line);
    expect(over.matchup!.card.notes).toContain(line);
    expect(over.matchup!.lineup_card!.notes).toContain(line);
  }, 120000);

  test("14 active with no IL status: the same check, no one named", () => {
    const o = run([...mine.map(ref), { name: back.name }]);
    expect(o.waiver!.forced_drop?.line).toBe("14 players for 13 spots: drop 1.");
    expect(o.team_card!.notes).toContain("14 players for 13 spots: drop 1.");
  }, 120000);

  test("13 active / 13 spots, the IL player still OUT: no forced drop, no line", () => {
    const o = run([...mine.map(ref), { ...back, injury: "OUT" }]);
    expect(o.waiver!.forced_drop).toBeUndefined();
    expect(o.warnings.some((x) => x.includes("players for"))).toBe(false);
    expect(o.team_card!.notes.some((x) => x.includes("players for"))).toBe(false);
  }, 120000);
});
