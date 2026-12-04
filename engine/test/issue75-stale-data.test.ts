import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { cardsOf, markBundled, markStale, staleNote } from "../src/stale";
import { renderMatchupCard, renderTeamCheckCard, renderTradeCard } from "../src/card";
import { renderWaiverCard } from "../src/card-waiver";
import { renderStreamingCard } from "../src/card-streaming";
import { renderOutlookCard } from "../src/card-outlook";

/** Issue #75: a warning, and one note on every card, when the data is more than 2 days older than `as_of`. */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) {
  const k = i % 7;
  days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
const candidates = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i)).slice(0, 9).map((i) => ({ name: nm(i) }));
const LEAGUE = { teams: 12, roster_spots: 13 };
const req = (as_of: string) => ({
  league: LEAGUE, roster, as_of,
  matchup: { weeks: 300, lineup_slots: 10, opponent_roster: opponent },
  waiver: { weeks: 300, lineup_slots: 10, horizon_weeks: 1, candidates, top: 3, adds_left: 2 },
  trade: { weeks: 300, lineup_slots: 10, horizon: "weeks" as const, horizon_weeks: 1, give: [roster[0]!], get: [opponent[0]!] },
  outlook: { record: { wins: 3, losses: 2 }, remaining: [{ week_start: "2026-11-30" }], playoffs: { teams: 4, first_week: "2026-12-07" }, weeks: 100, runs: 200 },
});
type Any = Record<string, any>;
const allCards = (o: Any) => [
  ["team", o.team_card, renderTeamCheckCard], ["matchup", o.matchup?.card, renderMatchupCard], ["waiver", o.waiver?.card, renderWaiverCard],
  ["streaming", o.waiver?.streaming_card, renderStreamingCard], ["trade", o.trade?.card, renderTradeCard], ["outlook", o.outlook?.card, renderOutlookCard],
] as [string, Any | undefined, (c: never) => string][];

describe("issue #75: old data", () => {
  const fresh = analyze(req(addDays("2026-11-23", 1)) as never, snapshot) as Any;
  const old = analyze(req(addDays("2026-11-23", 3)) as never, snapshot) as Any;
  test("every card is built", () => {
    for (const [k, c] of allCards(old)) expect(c, k).toBeDefined();
  });
  test("1 day old: no warning, no note", () => {
    expect(fresh.stale_data).toBeUndefined();
    for (const [, c, render] of allCards(fresh)) expect(render(c as never)).not.toContain("days old");
  });
  test("3 days old: stale_data, a warning, and the note on every card", () => {
    expect(old.stale_data).toEqual({ days_old: 3 });
    expect(old.warnings[0]).toContain("3 days old");
    for (const [k, c, render] of allCards(old)) {
      expect(c!.notes, k).toContain("Data is 3 days old.");
      expect(render(c as never), k).toContain("Data is 3 days old.");
    }
  });
}, 120000);

describe("issue #75: helpers", () => {
  test("marking twice adds the note once; outside the season nothing", () => {
    const out: Any = { warnings: [], team_card: { notes: [] }, matchup: { card: {} } };
    markStale(out, snapshot, "2026-11-28");
    markStale(out, snapshot, "2026-11-28");
    expect(out.team_card.notes).toEqual([staleNote(5)]);
    expect(out.matchup.card.notes).toEqual([staleNote(5)]);
    expect(out.warnings.length).toBe(1);
    const summer: Any = { warnings: [], team_card: { notes: [] } };
    markStale(summer, snapshot, "2027-07-01");
    expect(summer.stale_data).toBeUndefined();
  });
  test("the bundled copy is named on every card", () => {
    const out: Any = { warnings: [], snapshot: { generated_at: snapshot.generated_at }, trade: { card: { notes: ["x"] } }, waiver: { card: { notes: [] }, streaming_card: { notes: [] } } };
    markBundled(out, snapshot);
    expect(out.snapshot.source).toBe("bundled");
    expect(cardsOf(out).length).toBe(3);
    for (const c of cardsOf(out)) expect(c.notes![0]).toBe("Offline copy of the data, from Nov 23.");
  });
});
