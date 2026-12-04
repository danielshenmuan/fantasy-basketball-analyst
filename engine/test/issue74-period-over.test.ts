import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderMatchupCard } from "../src/card";

/**
 * Issue #74: as_of the day after the matchup period (2026-11-30 to 12-13) in a daily-lineup each-category league. With so_far:
 * the final, no simulation left and no streaming plan. Without: the next period, said in one card line. Never an error.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const start = "2026-11-30", end = "2026-12-13", asOf = "2026-12-14";
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) days[addDays(start, i)] = TEAMS.filter((_, k) => (i + k) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${asOf}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const roster = fixture.slice(20, 30).map((p) => ({ name: p.name }));
const opponent = fixture.slice(30, 40).map((p) => ({ name: p.name }));
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const, matchup_periods: [{ start, end }, { start: "2026-12-14", end: "2026-12-20" }] };
const you = { pts: 1100, reb: 420, ast: 260, stl: 70, blk: 40, fg3m: 120, tov: 150, fgm: 420, fga: 860, ftm: 180, fta: 230 };
const them = { pts: 1000, reb: 450, ast: 240, stl: 70, blk: 50, fg3m: 110, tov: 140, fgm: 380, fga: 800, ftm: 130, fta: 170 };
const zero = Object.fromEntries(TEAMS.map((t) => [t, 0]));
const run = (m: object, lg: object = league) =>
  analyzeLeague({ league: lg, roster, as_of: asOf, matchup: { week_start: start, week_label: "Week 7", weeks: 200, lineup_slots: 10, opponent, opponent_name: "Splash", daily: { from: asOf }, ...m } } as never, snapshot) as { matchup: any };

describe("matchup period over (issue #74)", () => {
  test("with so_far: the final, no error, no streaming plan", () => {
    const m = run({ so_far: { you, opponent: them, games_left: zero }, daily: { from: asOf, stream: {} } }).matchup;
    expect(m.period_over.final.score).toBe("5-3-1");
    expect(m.period_over.final.result).toBe("won");
    const res = Object.fromEntries(m.period_over.final.categories.map((c: { name: string; result: string }) => [c.name, c.result]));
    expect(res).toMatchObject({ PTS: "won", REB: "lost", AST: "won", STL: "tied", BLK: "lost", "3PM": "won", TO: "lost" });
    expect(m.daily).toBeUndefined();
    expect(m.streaming_card).toBeUndefined();
    expect(m.card.final.score).toBe("5-3-1");
    expect(m.card.header.note).toBe("Week 7 is over: you won, 5-3-1.");
    expect(renderMatchupCard(m.card)).toContain("5-3-1");
  });
  test("with so_far but no games_left (remaining_share): still the final", () => {
    const m = run({ so_far: { you, opponent: them, remaining_share: 0.4 } }).matchup;
    expect(m.period_over.final.score).toBe("5-3-1");
  });
  test("without so_far: the next period, one card line, the old opponent dropped", () => {
    const m = run({}).matchup;
    expect(m.period_over.showing).toEqual({ start: "2026-12-14", end: "2026-12-20", label: "Week 8" });
    expect(m.card.header.note).toBe("Week 7 is over; showing Week 8.");
    expect(m.card.header.week_label).toBe("Week 8");
    expect(m.card.header.period_start).toBe("2026-12-14");
    expect(m.opponent).toBe("typical");
    expect(m.period_over.final).toBeUndefined();
  });
  test("a two-week period_end with no league list: the next period has the same length", () => {
    const { matchup_periods: _p, ...lg } = league;
    const m = run({ period_end: end }, lg).matchup;
    expect(m.period_over.showing).toMatchObject({ start: "2026-12-14", end: "2026-12-27" });
  });
  test("custom categories: the final from the live score", () => {
    const lg = { ...league, categories: ["Points", "Rebounds", "Assists", "Field goal percentage", "Turnovers"] };
    const m = run({ so_far: { you: { fgm: 400, fga: 860, ftm: 180, fta: 230, fg3m: 120, reb: 420, ast: 260, turnovers: 150 }, opponent: { fgm: 380, fga: 800, ftm: 130, fta: 170, fg3m: 110, reb: 450, ast: 240, turnovers: 140 }, games_left: zero } }, lg).matchup;
    expect(m.period_over.final.score).toBe("2-3");
    expect(m.period_over.final.result).toBe("lost");
  });
});
