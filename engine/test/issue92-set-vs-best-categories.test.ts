import { describe, expect, test } from "bun:test";
import { analyze, renderLineupCard } from "../src";
import { snapshot, starters, lateBench, other, ref, nm, day } from "./daily-moves.fixture";

/**
 * Issue #92: in an each-category league `set_vs_best` gave only week win chances, which read 0% or 99% in a lopsided week, so a
 * lineup mistake showed no cost. It now also gives expected categories won (as set, your best, both best) in the same simulated
 * weeks, and the daily note and the lineup card use those. Fixture: the starters play today (Mon 11-23), the late bench does not.
 */
const team = [...starters, ...lateBench.slice(3, 6)];
// Today's lineup as set on the site: the first starter (with a game) benched for a bench player with no game today.
const setLineup = [{ date: day(0), starters: [nm(lateBench[3]!), ...starters.slice(1).map(nm)] }];
const run = (lg: object, daily: object) =>
  analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily", ...lg }, roster: team.map(ref), as_of: day(0),
    matchup: { week_start: day(0), weeks: 1500, lineup_slots: 10, opponent: other.map(ref), daily } } as never, snapshot).matchup!;

describe("issue #92: set lineup vs best lineup in expected categories", () => {
  test("each-category: a set lineup that benches a player with a game wins fewer expected categories than your best", () => {
    const m = run({ format: "h2h_each_category" }, { set_lineup: setLineup });
    const v = m.daily!.set_vs_best!;
    expect(v.missed.some((x) => x.side === "you" && x.date === day(0) && x.benched_with_game.includes(nm(starters[0]!)))).toBe(true);
    expect(v.as_set_expected_categories).toBeDefined();
    expect(v.as_set_expected_categories!).toBeLessThan(v.your_best_expected_categories!);
    expect(v.your_best_expected_categories!).toBe(v.best_expected_categories!); // the opponent set nothing
    // as set equals the headline expected categories with daily lineups
    expect(v.as_set_expected_categories!).toBe(m.daily!.each_category!.expected_categories_won);
    // the daily note quotes expected categories, not the week win chances
    const note = m.daily!.notes.find((n) => n.startsWith("Lineups as set on the site"))!;
    expect(note).toContain(`${v.as_set_expected_categories} expected categories won`);
    expect(note).not.toContain("to win the week");
    // the lineup card gives both
    const c = m.lineup_card!.set_vs_best!;
    expect(c.expected_categories_as_set).toBe(v.as_set_expected_categories!);
    expect(c.expected_categories_best).toBe(v.your_best_expected_categories!);
    expect(renderLineupCard(m.lineup_card!)).toContain("Expected categories as set");
  }, 120000);
  test("most-categories leagues are unchanged: week win chances only", () => {
    const m = run({}, { set_lineup: setLineup });
    const v = m.daily!.set_vs_best!;
    expect(v.as_set_expected_categories).toBeUndefined();
    expect(m.daily!.notes.find((n) => n.startsWith("Lineups as set on the site"))!).toContain("to win the week");
    expect(m.lineup_card!.set_vs_best!.expected_categories_as_set).toBeUndefined();
  }, 120000);
});
