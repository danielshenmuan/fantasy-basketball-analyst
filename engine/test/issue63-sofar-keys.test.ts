import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type PlayerSeason, type Snapshot } from "../src";
import type { AnyAnalyzeOutput } from "../src/analyzeAny";
import { prepareSoFar } from "../src/sofar";

/** Issue #63: a custom-category live score as Yahoo shows it (REB as a total), missing and unknown keys named, never dropped whole. */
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
// The repro's eleven categories.
const cats = ["Minutes", "Field goal percentage", "Free throw percentage", "3-pointers made", "Points", "Rebounds", "Assists", "Steals", "Blocks", "Turnovers", "Personal fouls"];
const done = { HOU: 0, BOS: 0, DEN: 0 };
const run = (so_far?: unknown) => analyzeLeague({ league: { teams: 12, roster_spots: 13, categories: cats }, roster, matchup: { weeks: 300, lineup_slots: 6, opponent: opp, ...(so_far ? { so_far } : {}) } } as never, snapshot) as AnyAnalyzeOutput;
const page = (reb: number) => ({ minutes: 600, fgm: 80, fga: 170, ftm: 30, fta: 40, fg3m: 20, reb, ast: 50, stl: 15, blk: 8, turnovers: 25, pf: 40 });

describe("custom so_far keys (issue #63)", () => {
  test("reb as the page shows it: counted, banked REB is the value sent", () => {
    const o = run({ you: page(140), opponent: page(90), games_left: done });
    const m = o.matchup!;
    expect(m.so_far_counted).toBe(true);
    expect(m.live_score).toBe("exact");
    expect(m.so_far_notes).toBeUndefined();
    const reb = m.category_status!.categories.find((c) => c.category === "REB")!;
    expect(reb.gap).toBe(50);
    expect(reb.win_pct).toBe(100);
  });
  test("prepareSoFar: reb becomes the rebound total when the league has no OREB / DREB", () => {
    const p = prepareSoFar({ reb: 77 }, { reb: 70 }, ["oreb", "dreb"], ["REB"]);
    expect(p.you.oreb! + p.you.dreb!).toBe(77);
    expect(p.notes).toEqual([]);
    const q = prepareSoFar({ reb: 77 }, { reb: 70 }, ["oreb", "dreb"], ["OREB", "REB"]);
    expect(q.notes.join(" ")).toContain("send oreb and dreb");
  });
  test("a missing stat keeps the live score and is named", () => {
    const { reb: _r, ...noReb } = page(0);
    const m = run({ you: noReb, opponent: page(90), games_left: done }).matchup!;
    expect(m.so_far_counted).toBe(true);
    expect(m.so_far_notes).toEqual(["so_far is missing oreb/dreb for your side: rebounds start from 0."]);
  });
  test("an unknown key is a warning, not ignored silently", () => {
    const o = run({ you: { ...page(100), threes: 4 }, opponent: page(90), games_left: done });
    expect(o.matchup!.so_far_counted).toBe(true);
    expect(o.warnings.join(" ")).toContain("threes");
  });
  test("pts is checked against 2·FGM + 3PM + FTM", () => {
    const ok = run({ you: { ...page(100), pts: 2 * 80 + 20 + 30 }, opponent: page(90), games_left: done }).matchup!;
    expect(ok.so_far_notes).toBeUndefined();
    const bad = run({ you: { ...page(100), pts: 150 }, opponent: page(90), games_left: done }).matchup!;
    expect(bad.so_far_counted).toBe(true);
    expect(bad.so_far_notes!.join(" ")).toContain("does not match 2·FGM + 3PM + FTM (210)");
  });
  test("one shot type missing keeps the rest of the live score; no shooting at all is still a fresh week", () => {
    const { ftm: _a, fta: _b, ...noFt } = page(100);
    const m = run({ you: noFt, opponent: page(90), games_left: done }).matchup!;
    expect(m.so_far_counted).toBe(true);
    expect(m.so_far_notes!.join(" ")).toContain("free throws start from 0");
    const { fgm: _c, fga: _d, ...noShots } = noFt;
    const f = run({ you: noShots, opponent: page(90), games_left: done }).matchup!;
    expect(f.live_score).toBe("fresh-week");
    expect(f.so_far_notes).toEqual(["so_far gives no shooting for your side (fgm/fga and ftm/fta, or fg_pct and ft_pct): the live score is not used."]);
  });
});
