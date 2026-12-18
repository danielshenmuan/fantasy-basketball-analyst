import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../src";
import { snapshot, mine, free, ref, day } from "./daily-moves.fixture";

/** Issue #220: never advise saving an add. Adds refresh every week; a pickup's only cost is the player dropped. */
const league = { teams: 12, roster_spots: 13, format: "h2h_each_category", lineup_lock: "daily" };
const waiver = { candidates: free.map(ref), horizon_weeks: 1, weeks: 300, lineup_slots: 10 };
const SAVE = /save (your|an|the) add|saving (an|your) add|hold (an|your|the) add|can wait for next week|for a better pickup/i;

describe("issue #220: no save-your-add advice", () => {
  test("no adds left: the note says no pickup can be made, never that the moves can wait (before: 'can wait for next week')", () => {
    const w = analyze({ league, roster: mine.map(ref), as_of: day(0), waiver: { ...waiver, adds_left: 0 } } as never, snapshot).waiver!;
    expect(w.best_use_of_adds!.note).toBe("You have no adds left this week, so no pickup can be made this matchup.");
    expect(JSON.stringify(w)).not.toMatch(SAVE);
  }, 60000);

  test("with adds left, the group spends every add that still helps (no add is held back)", () => {
    const w = analyze({ league, roster: mine.map(ref), as_of: day(0), waiver: { ...waiver, adds_left: 2 } } as never, snapshot).waiver!;
    const b = w.best_use_of_adds!;
    expect(b.moves.length).toBe(2);
    expect(b.delta_categories!).toBeGreaterThan(0);
    expect(JSON.stringify(w)).not.toMatch(SAVE);
  }, 60000);

  test("no engine text or skill suggests saving an add (only the rule that forbids it names the phrase)", () => {
    const src = join(import.meta.dir, "../src");
    const files = readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith(".ts"));
    for (const f of files) expect([f, readFileSync(join(src, f), "utf8").match(SAVE)?.[0]]).toEqual([f, undefined]);
    const skills = join(import.meta.dir, "../../skills");
    for (const d of readdirSync(skills)) {
      let s: string;
      try { s = readFileSync(join(skills, d, "SKILL.md"), "utf8"); } catch { continue; }
      const bad = s.split("\n").filter((l) => SAVE.test(l) && !l.includes("Never advise saving an add"));
      expect([d, bad]).toEqual([d, []]);
    }
  });
});
