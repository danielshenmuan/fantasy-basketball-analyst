import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderMatchupCard } from "../src/card";
import { renderLineupCard } from "../src/card-lineup";
import { renderStreamingCard } from "../src/card-streaming";

/**
 * Issue #109: a matchup run with `matchup.scenarios` (the user's what-ifs) gave a card that looked exactly like the real
 * projection. Every card the matchup returns (matchup, lineup, streaming) now carries one line naming the what-ifs that changed
 * anyone's games; a run without scenarios, or with one that changes nothing, carries none.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const start = "2026-11-30", end = "2026-12-13", asOf = "2026-12-08";
const days: Record<string, string[]> = {};
for (let i = 0; i < 21; i++) days[addDays(start, i)] = TEAMS.filter((_, k) => (i + k) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${asOf}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const roster = fixture.slice(20, 30).map((p) => ({ name: p.name }));
const opponent = fixture.slice(30, 40).map((p) => ({ name: p.name }));
const candidates = fixture.slice(60, 66).map((p) => ({ name: p.name }));
const mine = roster[0]!.name, theirs = opponent[0]!.name;
const each = { teams: 10, roster_spots: 13, lineup_lock: "daily" as const, format: "h2h_each_category" as const, matchup_periods: [{ start, end }] };
const run = (lg: object, m: object = {}) =>
  (analyzeLeague({ league: lg, roster, as_of: asOf, matchup: { week_start: start, weeks: 150, lineup_slots: 10, opponent, opponent_name: "Opp", ...m } } as never, snapshot) as { matchup: any }).matchup;
const scenarios = [{ name: mine, out_until: "2026-12-13" }, { side: "opponent", name: theirs, returns: "2026-12-12" }];
const LINE = `What-if: ${mine} out through Dec 13; ${theirs} (them) back Dec 12. Your assumptions, not the real projection.`;

describe("what-if scenarios are named on the cards (issue #109)", () => {
  test("matchup, lineup and streaming cards carry the line; the HTML shows it", () => {
    const m = run(each, { scenarios, daily: { stream: { candidates, adds_left: 2 } } });
    expect(m.card.what_if).toBe(LINE);
    expect(renderMatchupCard(m.card)).toContain("fa-whatif");
    expect(renderMatchupCard(m.card)).toContain(`What-if: ${mine} out through Dec 13`);
    expect(m.lineup_card.what_if).toBe(LINE);
    expect(renderLineupCard(m.lineup_card)).toContain(`${theirs.replace(/'/g, "&#39;")} (them) back Dec 12`);
    expect(m.streaming_card.what_if).toBe(LINE);
    expect(renderStreamingCard(m.streaming_card)).toContain("Your assumptions");
  }, 60000);

  test("without scenarios: no line on any card", () => {
    const m = run(each, { daily: { stream: { candidates, adds_left: 2 } } });
    expect(m.card.what_if).toBeUndefined();
    expect(m.lineup_card.what_if).toBeUndefined();
    expect(m.streaming_card.what_if).toBeUndefined();
    expect(renderMatchupCard(m.card)).not.toContain("fa-whatif");
    expect(renderLineupCard(m.lineup_card)).not.toContain("What-if");
  }, 60000);

  test("a scenario that changes no game (after the period) is not named", () => {
    const m = run(each, { scenarios: [{ name: mine, out_from: "2026-12-20", out_until: "2026-12-25" }] });
    expect(m.card.what_if).toBeUndefined();
  }, 60000);

  test("one what-if: singular wording; weekly model and custom categories (other engine) too", () => {
    const m = run({ ...each, lineup_lock: "weekly" }, { scenarios: [scenarios[0]] });
    expect(m.card.what_if).toBe(`What-if: ${mine} out through Dec 13. Your assumption, not the real projection.`);
    const cats = ["Field goal percentage", "Free throw percentage", "3-pointers made", "Points", "Rebounds", "Assists", "Steals", "Blocks", "Turnovers", "Personal fouls"];
    const a = run({ ...each, categories: cats }, { scenarios });
    expect(a.card.what_if).toBe(LINE);
    expect(renderMatchupCard(a.card)).toContain("fa-whatif");
  }, 60000);
});
