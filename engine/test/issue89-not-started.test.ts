import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderMatchupCard } from "../src/card";

/**
 * Issue #89: a matchup preview for next week (as_of Mon 2026-12-07, week_start 2026-12-14, no so_far) said
 * "live score: fresh-week" and "Games left". A period that has not started has no live score: `not_started`, no live-score
 * pill (the card says when it starts) and "Games", not "Games left". A week under way with no so_far keeps fresh-week.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const asOf = "2026-12-07", next = "2026-12-14";
const days: Record<string, string[]> = {};
for (let i = 0; i < 21; i++) days[addDays(asOf, i)] = TEAMS.filter((_, k) => (i + k) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${asOf}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const roster = fixture.slice(20, 30).map((p) => ({ name: p.name }));
const opponent = fixture.slice(30, 40).map((p) => ({ name: p.name }));
const periods = [{ start: asOf, end: "2026-12-13" }, { start: next, end: "2026-12-20" }];
const each = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const, matchup_periods: periods };
const run = (lg: object, m: object) =>
  analyzeLeague({ league: lg, roster, as_of: asOf, matchup: { week_label: "Week 8", weeks: 200, lineup_slots: 10, opponent, opponent_name: "Opp", ...m } } as never, snapshot) as { matchup: any };

describe("next week's preview has no live score (issue #89)", () => {
  test("future week_start, no so_far, daily lineups: not_started, no live-score pill, 'Games' not 'Games left'", () => {
    const m = run(each, { week_start: next, daily: {} }).matchup;
    expect(m.live_score).toBe("not_started");
    expect(m.card.header.live_score).toBe("not_started");
    const html = renderMatchupCard(m.card);
    expect(html).not.toContain("live score");
    expect(html).toContain("starts Mon Dec 14");
    expect(html).toContain("Games: you");
    expect(html).not.toContain("Games left");
    expect(m.assumptions.join(" ")).not.toContain("FRESH-WEEK");
  });
  test("future week, custom categories (other engine): not_started, no pill", () => {
    const cats = ["Field goal percentage", "Free throw percentage", "3-pointers made", "Points", "Rebounds", "Assists", "Steals", "Blocks", "Turnovers", "Personal fouls"];
    const m = run({ ...each, categories: cats }, { week_start: next }).matchup;
    expect(m.live_score).toBe("not_started");
    expect(renderMatchupCard(m.card)).not.toContain("live score");
  });
  test("future week, points league: not_started", () => {
    const m = run({ ...each, format: "points", scoring: { pts: 1, reb: 1.2, ast: 1.5, stl: 3, blk: 3, tov: -1 } }, { week_start: next }).matchup;
    expect(m.live_score).toBe("not_started");
    expect(renderMatchupCard(m.card)).not.toContain("live score");
  });
  test("the week under way with no so_far keeps fresh-week and its pill", () => {
    const m = analyzeLeague({ league: each, roster, as_of: "2026-12-09", matchup: { week_start: asOf, weeks: 200, lineup_slots: 10, opponent } } as never, snapshot) as { matchup: any };
    expect(m.matchup.live_score).toBe("fresh-week");
    const html = renderMatchupCard(m.matchup.card);
    expect(html).toContain("live score: fresh-week");
    expect(html).toContain("Games left");
  });
});
