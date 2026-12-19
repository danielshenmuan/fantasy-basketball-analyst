import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// ANA-259: the Needs Node check must come before any route or question, so Claude can't skip it.
const root = join(import.meta.dir, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("ANA-259: Needs Node comes first", () => {
  test("reading-a-league puts Needs Node before the fallback ladder and the Yahoo pages", () => {
    const s = read("skills/analyst/reading-a-league.md");
    const node = s.indexOf("## Needs Node");
    expect(node).toBeGreaterThan(-1);
    expect(node).toBeLessThan(s.indexOf("## Fallback ladder"));
    expect(node).toBeLessThan(s.indexOf("## Yahoo (basketball.fantasysports"));
    expect(s).toContain("That line is the whole reply");
  });

  test("setup checks Node in step 0, before asking where the league lives", () => {
    const s = read("skills/setup/SKILL.md");
    const zero = s.indexOf("## 0. Check Node before anything else");
    expect(zero).toBeGreaterThan(-1);
    expect(zero).toBeLessThan(s.indexOf("## 2. Find out where the league lives"));
    expect(s).toContain("The one exception is missing Node (step 0): it ends the run");
    expect(s).toContain("`~/.fantasy-analyst/*.json`");
  });

  test("every skill's pointer to the Needs Node section still finds it", () => {
    const s = read("skills/analyst/reading-a-league.md");
    for (const p of ["skills/analyst/SKILL.md", "skills/matchup/SKILL.md", "skills/team-check/SKILL.md", "skills/draft/SKILL.md"]) {
      expect(read(p)).toContain('"Needs Node"');
    }
    expect(s).toMatch(/^## Needs Node/m);
  });
});
