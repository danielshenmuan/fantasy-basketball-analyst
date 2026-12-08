import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";

/**
 * Issue #97: in a daily-lock league the typical opponent played only its best 10 players' weekly games, with no bench and no
 * fill-ins on idle days, while your side got both; a roster's daily-lock weekly chances sat far above its weekly-lock ones
 * (PTS 46% against 7%). Since #90 (PR #94) the typical opponents are full drafted rosters (league `roster_spots`) fielded day by
 * day through the same daily lineup code (matchup.ts `dayPicker`), so a typical roster is about even either way, and daily lock
 * moves a roster only by its own real fill-in edge.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const MON = "2026-12-07";
const days: Record<string, string[]> = {};
for (let i = 0; i < 14; i++) {
  const k = i % 7;
  days[addDays(MON, i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${MON}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const TEAMS_N = 12, SPOTS = 13;
// A typical drafted roster: a 12-team snake draft by points + rebounds + assists, the middle pick's team.
const order = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const team = (slot: number) => Array.from({ length: SPOTS }, (_, r) => order[r * TEAMS_N + (r % 2 === 0 ? slot : TEAMS_N - 1 - slot)]!).map((i) => ({ name: fixture[i]!.name }));
const league = (lock: "daily" | "weekly") => ({ teams: TEAMS_N, roster_spots: SPOTS, format: "h2h_each_category" as const, lineup_lock: lock });
const run = (roster: { name: string }[], lock: "daily" | "weekly") =>
  analyze({ league: league(lock), roster, as_of: MON, matchup: { week_start: MON, weeks: 3000, lineup_slots: 10 } }, snapshot).matchup!;

describe("issue #97: typical opponents carry a full roster with daily fill-ins", () => {
  const mid = team(5);
  test("a typical drafted roster is about even, daily or weekly (about 4.5 of 9)", () => {
    for (const lock of ["daily", "weekly"] as const) {
      const m = run(mid, lock);
      expect(Math.abs(m.each_category!.expected_categories_won - 4.5)).toBeLessThan(1.2);
    }
  }, 60000);
  test("daily lock moves a roster only by its own fill-in edge, not tens of points per category", () => {
    const d = run(mid, "daily"), w = run(mid, "weekly");
    expect(Math.abs(d.each_category!.expected_categories_won - w.each_category!.expected_categories_won)).toBeLessThan(0.6);
    for (const c of Object.keys(w.categories)) expect(Math.abs(d.categories[c as keyof typeof d.categories] - w.categories[c as keyof typeof w.categories])).toBeLessThan(20);
    expect(d.assumptions.join(" ")).toContain("each day among those with a game");
  }, 60000);
});
