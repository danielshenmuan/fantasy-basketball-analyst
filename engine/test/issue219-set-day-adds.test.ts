import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, buildWaiverCard, renderWaiverCard, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { lineupFullLine } from "../src/card-waiver";

/**
 * Issue #219: on a day whose lineup is set on the site (Yahoo's per-day lineup, #168), only the set players were allowed to play,
 * so an add was never counted on that day, even in a slot the set lineup leaves open. Every streamer then scored the same: the
 * change came from the drop alone. Now the set players play first and an add may fill a slot the set lineup leaves open.
 *
 * Schedule: the roster's teams (A1 to A3) play Mon, Wed, Fri (+ one weekend day); the free agents' team B1 plays Tue, Thu, Sat.
 * Tue and Thu are set on the site with ten rostered players who have no game: every slot is open to an add.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["A1", "A2", "A3", "B1", "C1", "D1"];
const sched: Record<string, number[]> = { A1: [0, 2, 4, 5], A2: [0, 2, 4, 6], A3: [0, 2, 4, 6], B1: [1, 3, 5], C1: [0, 2, 4], D1: [0, 2, 4] };
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => sched[t]!.includes(i));
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const nm = (i: number) => fixture[i]!.name;
const roster = rank.filter((i) => teamOf(i).startsWith("A")).slice(20, 33).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).filter((i) => !roster.some((r) => r.name === nm(i))).map((i) => ({ name: nm(i) }));
const used = new Set([...roster, ...opponent].map((r) => r.name));
const b1 = rank.slice(40, 200).filter((i) => !used.has(nm(i)) && teamOf(i) === "B1").slice(0, 3).map((i) => ({ name: nm(i) }));
const setTue = { date: day(1), starters: roster.slice(0, 10).map((r) => r.name) };
const setThu = { date: day(3), starters: roster.slice(0, 10).map((r) => r.name) };
const run = (daily: object) =>
  analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily", format: "h2h_each_category" }, roster, as_of: day(0),
    matchup: { week_start: day(0), weeks: 1500, lineup_slots: 10, opponent, daily: { stream: { candidates: b1, top: 3 }, ...daily } } } as never, snapshot).matchup!;

describe("issue #219: an add is counted in a slot a set lineup leaves open", () => {
  test("a streamer with games on set days with open slots is counted on those days", () => {
    const m = run({ set_lineup: [setTue, setThu] });
    const mv = m.daily!.streaming!.moves[0]!;
    expect(mv.days_played).toEqual([day(1), day(3), day(5)]);
    expect(mv.counted_days).toContain(day(1));
    expect(mv.counted_days).toContain(day(3));
    expect(mv.full_days).toEqual(mv.days_played.filter((d) => !mv.counted_days.includes(d)));
  }, 120000);

  test("the same streamer scores the same whether Tue and Thu are set (with open slots) or not", () => {
    const set = run({ set_lineup: [setTue, setThu] }).daily!.streaming!.moves;
    const free = run({}).daily!.streaming!.moves;
    for (const a of set) {
      const b = free.find((x) => x.add === a.add && x.drop === a.drop);
      if (!b) continue;
      expect(a.counted_days).toEqual(b.counted_days);
    }
  }, 120000);

  test("candidates no longer score identically: each one's own games count", () => {
    const moves = run({ set_lineup: [setTue, setThu] }).daily!.streaming!.moves;
    expect(moves.length).toBeGreaterThan(1);
    expect(new Set(moves.map((x) => x.delta_categories)).size).toBeGreaterThan(1);
  }, 120000);

  test("a full set lineup still keeps the add out, and a rostered player left on the bench stays there", () => {
    // Monday: all of the roster's teams play; a set lineup of ten players who play fills every slot.
    const monFull = { date: day(0), starters: roster.slice(0, 10).map((r) => r.name) };
    const m = run({ set_lineup: [monFull] });
    const mon = m.daily!.lineup_by_day.find((x) => x.date === day(0))!;
    expect(mon.starters.map((s) => s.name).sort()).toEqual(roster.slice(0, 10).map((r) => r.name).sort());
    // Set with only nine: the tenth slot stays open to adds, not to the benched rostered players.
    const nine = { date: day(0), starters: roster.slice(0, 9).map((r) => r.name) };
    const m9 = run({ set_lineup: [nine] });
    expect(m9.daily!.lineup_by_day.find((x) => x.date === day(0))!.starters.length).toBe(9);
  }, 120000);
});

describe("issue #219: the waiver card says when the lineup is full", () => {
  test("every add sits: one line names the full days instead of same numbers", () => {
    expect(lineupFullLine([day(1), day(3)])).toBe("Your lineup is full on Tue, Thu, so none of these adds would be counted this matchup: this matchup's change comes from the drop alone.");
    const tm = (counted: number) => ({ games: 2, days_played: [day(1), day(3)], counted_days: counted ? [day(1)] : [], counted_games: counted, full_days: counted ? [day(3)] : [day(1), day(3)], week_win_pct: 50, delta_points: 1, expected_categories: 4.5, delta_categories: 0.06 });
    const move = (add: string, counted: number) => ({ add, drop: "X", delta_points: 1, delta_categories: 0.06, this_matchup: tm(counted) });
    const out = (counted: number) => ({ moves: [move("A", counted), move("B", counted)], not_ranked: [], baseline_week_win_pct: 50, baseline_expected_categories: 4.4, this_matchup_baseline: { week_win_pct: 50, expected_categories: 4.4 } });
    const ctx = { live: true, each: true, periodWeeks: [1], categoryOrder: ["PTS"], status: [] };
    const full = buildWaiverCard(out(0) as never, ctx as never);
    expect(full.notes[0]).toBe(lineupFullLine([day(1), day(3)]));
    expect(renderWaiverCard(full)).toContain("0 counted (lineup full Tue, Thu)");
    const some = buildWaiverCard(out(1) as never, ctx as never);
    expect(some.notes.some((n) => n.startsWith("Your lineup is full"))).toBe(false);
    expect(renderWaiverCard(some)).toContain("1 counted (lineup full Thu)");
  });
});
