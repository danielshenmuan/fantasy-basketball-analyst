import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { analyzeLeague } from "../src";
import { draftHelp, draftValues, measuredWeights, snakeTeam, type DraftHelpOutput } from "../src/draft";
import type { Snapshot } from "../src/snapshot";

/**
 * ANA-11 (issue #11): draft help. Shortlist by measured value, per-candidate simulated finish of the draft with common random
 * numbers, score = season-long week win chance (expected categories in each-category leagues).
 */
const snap = JSON.parse(readFileSync(new URL("../../skills/team-check/data/snapshot.json", import.meta.url), "utf8")) as Snapshot;
const league = { teams: 12, roster_spots: 13, format: "h2h_one_win" };
const FIRST4 = ["Nikola Jokic", "Shai Gilgeous-Alexander", "Victor Wembanyama", "Luka Doncic"];
const quick = { leagues: 24, weeks: 60, candidates: 6 };
const run = (draft: object, lg: object = league) => draftHelp({ league: lg, draft: { my_slot: 5, picks: FIRST4, ...quick, ...draft } } as never, snap);

describe("ANA-11 draft help", () => {
  test("snake order: round 1 forward, round 2 back", () => {
    expect([0, 11, 12, 23, 24].map((k) => snakeTeam(k, 12))).toEqual([0, 11, 11, 0, 0]);
  });

  test("measured weights: strongest category is 1, every weight in (0, 1], steals count less than points", () => {
    const v = draftValues({ league }, snap);
    const w = v.weights!;
    expect(Math.max(...Object.values(w))).toBeCloseTo(1, 10);
    for (const x of Object.values(w)) { expect(x).toBeGreaterThan(0); expect(x).toBeLessThanOrEqual(1); }
    expect(w.STL!).toBeLessThan(w.PTS!);
    expect(w["FG%"]!).toBeLessThan(w.PTS!);
  });

  test("measuredWeights works for a custom category list with double-doubles and a ratio", () => {
    const v = draftValues({ league: { ...league, categories: ["Points", "Rebounds", "Assists", "Double-doubles", "A/T"] } }, snap);
    expect(Object.keys(v.weights!)).toEqual(["PTS", "REB", "AST", "DD", "A/T"]);
    for (const x of Object.values(v.weights!)) expect(Number.isFinite(x)).toBe(true);
    expect(typeof measuredWeights).toBe("function");
  }, 30000);

  test("shortlist is the best available by measured value; drafted players are never candidates", () => {
    const o = run({});
    const v = draftValues({ league }, snap);
    const taken = new Set(FIRST4.map((n) => n.toLowerCase()));
    const best = v.players.filter((p) => !taken.has(p.name.toLowerCase())).sort((a, b) => b.measured - a.measured).slice(0, 6).map((p) => p.name).sort();
    expect(o.candidates.map((c) => c.name).sort()).toEqual(best);
    for (const c of o.candidates) expect(taken.has(c.name.toLowerCase())).toBe(false);
  }, 30000);

  test("ranked by score, the best has gap 0 and leads the tie group; same seed gives the same answer", () => {
    const a = run({}), b = run({});
    expect(a.candidates.map((c) => [c.name, c.score])).toEqual(b.candidates.map((c) => [c.name, c.score]));
    const s = a.candidates.map((c) => c.score);
    expect([...s].sort((x, y) => y - x)).toEqual(s);
    expect(a.candidates[0]!.gap).toBe(0);
    expect(a.tie_group[0]).toBe(a.top_choice);
    for (const c of a.candidates) expect(c.tied_with_best).toBe(a.tie_group.includes(c.name));
    expect(a.scored_by).toBe("week_win_pct");
    expect(a.pick).toEqual({ overall: 5, round: 1, your_next: 20, picks_until_next: 15 });
    expect(a.say).toContain(a.top_choice);
  }, 60000);

  test("not your turn: says which pick is yours", () => {
    expect(() => run({ my_slot: 7 })).toThrow(/pick 5 is not yours: your next pick is 7/);
  });

  test("a pick not in the data is not valued and counts as replacement level", () => {
    const picks = [...FIRST4, "Somebody Notaplayer", ...Array.from({ length: 14 }, (_, i) => `Filler ${i}`)];
    // my_slot 5 owns pick 5 (index 4) and pick 20 (index 19)
    const o = run({ picks });
    expect(o.pick.overall).toBe(20);
    expect(o.not_valued).toEqual(["Somebody Notaplayer"]);
    expect(o.your_roster).toEqual([{ name: "Somebody Notaplayer", valued: false }]);
    expect(o.warnings.join(" ")).toContain("not valued");
  }, 60000);

  test("the available list limits the candidates and its positions fill your slots", () => {
    const v = draftValues({ league }, snap);
    const names = v.players.sort((a, b) => b.measured - a.measured).filter((p) => !FIRST4.includes(p.name)).slice(0, 200).map((p) => p.name);
    const available = names.map((name, i) => ({ name, positions: ["PG", "SG", "SF", "PF", "C"][i % 5] }));
    const lg = { ...league, slots: ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"] };
    const o = run({ available: available.slice(3), my_positions: {} }, lg);
    for (const c of o.candidates) expect(names.slice(3)).toContain(c.name);
    expect(o.candidates.map((c) => c.name)).not.toContain(names[0]);
    expect(o.lineup).toBe("slots");
    expect(o.candidates[0]!.positions).toBeDefined();
    // Without positions the slots are not used, and the output says so.
    const p = run({}, lg);
    expect(p.lineup).toBe("best_n");
    expect(p.assumptions.join(" ")).toContain("positions not checked");
  }, 60000);

  test("each-category leagues score expected categories won; points leagues the week win chance on points", () => {
    const e = run({}, { ...league, format: "h2h_each_category" });
    expect(e.scored_by).toBe("expected_categories");
    expect(e.candidates[0]!.score).toBeGreaterThan(0);
    expect(e.candidates[0]!.score).toBeLessThanOrEqual(9);
    const p = run({}, { teams: 12, roster_spots: 13, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 } });
    expect(p.scored_by).toBe("week_win_pct_points");
    expect(p.weights).toBeUndefined();
    for (const c of p.candidates) expect(c.measured_value).toBe(c.plain_value);
  }, 60000);

  test("analyzeLeague routes a request with `draft` to draft help, with no roster", () => {
    const o = analyzeLeague({ league, draft: { my_slot: 5, picks: FIRST4, ...quick } } as never, snap) as unknown as DraftHelpOutput;
    expect(o.kind).toBe("draft_help");
    expect(o.candidates.length).toBe(6);
  }, 30000);
});
