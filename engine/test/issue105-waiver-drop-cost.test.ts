import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderStreamingCard } from "../src";
import { buildWaiverStreamingCard } from "../src/card-streaming";

/**
 * Issue #105: the waiver's `best_use_of_adds` dropped a player clearly better for the rest of the season (a starting guard) for a
 * streamer, with no season check and no drop cost shown. It now runs the streaming plan's season check (#58) and carries
 * `drop_cost` on each group move with a drop.
 *
 * Fixture: a season-long schedule (20 weeks, every team every other day) so the weeks after the horizon are known. The roster's
 * best player is out until after a one-week horizon: over the horizon alone, dropping him for a streamer is pure gain.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 140; i++) days[day(i)] = TEAMS.filter((_, t) => (t + i) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const star = nm(rank[0]!);
const roster = [{ name: star, injury: "Out", return_date: day(9) }, ...rank.slice(41, 53).map((i) => ({ name: nm(i) }))];
const candidates = rank.slice(60, 72).map((i) => ({ name: nm(i) }));
const league = { teams: 12, roster_spots: 13, format: "h2h_each_category" };
const run = (extra: object = {}, lg: object = league) =>
  analyze({ league: lg, roster, as_of: day(0), team_name: "Downtown Splash", waiver: { candidates, horizon_weeks: 1, weeks: 400, lineup_slots: 10, adds_left: 3, ...extra } } as never, snapshot).waiver!;

describe("issue #105: best use of adds never drops a player clearly better for the rest of the season", () => {
  const w = run();
  const b = w.best_use_of_adds!;
  test("over the horizon alone, dropping the star is a listed single move (the unchecked engine wanted it)", () => {
    expect(w.moves.some((m) => m.drop === star)).toBe(true);
  }, 120000);
  test("the group of adds does not drop him, and lists him as kept by the season check", () => {
    expect(b.moves.every((m) => m.drop !== star)).toBe(true);
    expect(b.season_cost_blocked).toContain(star);
  }, 120000);
  test("each group move with a drop carries its rest-of-season cost", () => {
    const withDrop = b.moves.filter((m) => m.drop !== null);
    expect(withDrop.length).toBeGreaterThan(0);
    for (const m of withDrop) {
      expect(m.drop_cost).toBeDefined();
      expect(typeof m.drop_cost!.delta_categories).toBe("number");
    }
  }, 120000);
});

describe("issue #105: the streaming card shows the drop cost tag", () => {
  test("a group move whose drop costs a real amount shows the tag, as the matchup streaming card does", () => {
    const w = run();
    const b = w.best_use_of_adds!;
    const card = buildWaiverStreamingCard(w, { periodWeeks: [1], each: true })!;
    for (let i = 0; i < card.plan.length; i++) expect(card.plan[i]!.drop_cost ?? "").toBe(b.moves[i]!.drop_cost?.text ?? "");
    expect(b.moves.some((m) => m.drop_cost?.text)).toBe(true);
    const html = renderStreamingCard(card);
    for (const m of b.moves) if (m.drop_cost?.text) expect(html).toContain(m.drop_cost.text);
  }, 120000);
});

describe("issue #105: points leagues get the same season check and cost", () => {
  const scoring = { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 };
  const w = run({}, { teams: 12, roster_spots: 13, format: "points", scoring });
  const b = w.best_use_of_adds!;
  test("the star is a single move over the horizon, but the group never drops him", () => {
    expect(w.moves.some((m) => m.drop === star)).toBe(true);
    expect(b.moves.every((m) => m.drop !== star)).toBe(true);
    expect(b.season_cost_blocked).toContain(star);
  }, 120000);
  test("each group move with a drop carries its cost in week win chance, and the card shows a real one", () => {
    const withDrop = b.moves.filter((m) => m.drop !== null);
    expect(withDrop.length).toBeGreaterThan(0);
    for (const m of withDrop) {
      expect(typeof m.drop_cost!.week_win_points).toBe("number");
      expect(m.drop_cost!.delta_categories).toBeUndefined();
    }
    const card = buildWaiverStreamingCard(w, { periodWeeks: [1] })!;
    for (let i = 0; i < card.plan.length; i++) expect(card.plan[i]!.drop_cost ?? "").toBe(b.moves[i]!.drop_cost?.text ?? "");
    for (const m of b.moves) if (m.drop_cost?.text) expect(m.drop_cost.text).toMatch(/% win chance\/wk rest of season$/);
  }, 120000);
});
