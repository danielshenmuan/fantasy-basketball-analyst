import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type PlayerSeason, type Snapshot } from "../src";
import type { AnyAnalyzeOutput } from "../src/analyzeAny";
import { prepareSoFar } from "../src/sofar";

/** Issue #88: a league scoring OREB and REB; Yahoo shows banked OREB and REB, not DREB. DREB = REB − OREB. */
const fixture = fx.players as unknown as PlayerSeason[];
const teamOf = ["HOU", "BOS", "DEN"];
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-25T06:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: teamOf[i % 3], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", weeks: [{ start: "2026-11-23", games: { HOU: 4, BOS: 4, DEN: 4 } }] },
};
const roster = ["James Harden", "Josh Giddey", "Darius Garland", "Jayson Tatum", "Quentin Grimes", "Onyeka Okongwu", "Kevin Porter", "Herb Jones", "Gui Santos"].map((name) => ({ name }));
const opp = ["Nikola Jokic", "Jalen Williams", "Gui Santos"].map((name) => ({ name }));
// Eleven categories including OREB and REB, as in the repro.
const cats = ["Minutes", "Field goal percentage", "Free throw percentage", "3-pointers made", "Points", "Offensive rebounds", "Rebounds", "Assists", "Steals", "Blocks", "Turnovers", "Personal fouls"];
const done = { HOU: 0, BOS: 0, DEN: 0 };
const run = (so_far?: unknown) => analyzeLeague({ league: { teams: 12, roster_spots: 13, categories: cats }, roster, matchup: { weeks: 300, lineup_slots: 6, opponent: opp, ...(so_far ? { so_far } : {}) } } as never, snapshot) as AnyAnalyzeOutput;
const page = (oreb: number, reb: number) => ({ minutes: 600, fgm: 80, fga: 170, ftm: 30, fta: 40, fg3m: 20, oreb, reb, ast: 50, stl: 15, blk: 8, turnovers: 25, pf: 40 });

describe("OREB + REB so_far, no DREB (issue #88)", () => {
  test("the repro shape: REB gap is the total lead (+27), OREB gap is −3, no missing-dreb note", () => {
    const m = run({ you: page(38, 177), opponent: page(41, 150), games_left: done }).matchup!;
    expect(m.so_far_counted).toBe(true);
    expect(m.so_far_notes).toBeUndefined();
    const gap = (c: string) => m.category_status!.categories.find((x) => x.category === c)!.gap;
    expect(gap("REB")).toBe(27);
    expect(gap("OREB")).toBe(-3);
  });
  test("same result as sending oreb + dreb", () => {
    const a = run({ you: page(38, 177), opponent: page(41, 150), games_left: done }).matchup!;
    const split = (o: number, r: number) => { const { reb: _r, ...p } = page(o, r); return { ...p, dreb: r - o }; };
    const b = run({ you: split(38, 177), opponent: split(41, 150), games_left: done }).matchup!;
    expect(a.category_status).toEqual(b.category_status);
  });
  test("prepareSoFar: dreb = reb − oreb, and oreb = reb − dreb", () => {
    const p = prepareSoFar({ oreb: 38, reb: 177 }, { dreb: 109, reb: 150 }, ["oreb", "dreb"], ["OREB", "REB"]);
    expect(p.you.dreb).toBe(139);
    expect(p.opponent.oreb).toBe(41);
    expect(p.notes).toEqual([]);
  });
  test("reb below oreb: warned, and dreb falls back to 0 as before", () => {
    const p = prepareSoFar({ oreb: 38, reb: 30 }, { oreb: 41, reb: 150 }, ["oreb", "dreb"], ["OREB", "REB"]);
    expect(p.you.dreb).toBe(0);
    expect(p.opponent.dreb).toBe(109);
    expect(p.notes.join(" ")).toContain("so_far.reb (30) is less than so_far.oreb (38) for your side");
    expect(p.notes.join(" ")).toContain("so_far is missing dreb for your side");
  });
});
