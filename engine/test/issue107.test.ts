import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";
import type { RotoOutput } from "../src/analyzeRoto";
import { buildRotoWaiverCard } from "../src/card-roto";

// Issue #107: a roto waiver request built the documented way (the free-agent pool as `candidate_lists`) must score those
// players, not silently ignore them and say "No pickup raises your expected roto points".
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS"];
const ext = (a: PlayerSeason["averages"]) => ({ ...a, fgm: a.fga * a.fg_pct, ftm: a.fta * a.ft_pct, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.05, td_rate: 0.002 });
const days: Record<string, string[]> = {};
for (let d = Date.parse("2026-11-16T00:00:00Z"); d <= Date.parse("2027-04-11T00:00:00Z"); d += 86400000) {
  const date = new Date(d).toISOString().slice(0, 10), k = Math.round((d - Date.parse("2026-11-16T00:00:00Z")) / 86400000);
  days[date] = TEAMS.filter((_, i) => (k + i) % 2 === 0);
}
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-16T00:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const byValue = [...fixture].sort((a, b) => b.averages.pts + b.averages.reb + b.averages.ast - (a.averages.pts + a.averages.reb + a.averages.ast));
const S = 6;
const rosters: string[][] = Array.from({ length: S }, () => []);
byValue.slice(0, S * 10).forEach((p, i) => { const r = Math.floor(i / S), t = r % 2 === 0 ? i % S : S - 1 - (i % S); rosters[t]!.push(p.name); });
const NINE = ["Points", "Rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Field goal percentage", "Free throw percentage", "Turnovers"];
const totalsOf = (names: string[]) => {
  const ps = names.map((n) => fixture.find((p) => p.name === n)!), sum = (f: (a: ReturnType<typeof ext>) => number) => ps.reduce((s, p) => s + 20 * f(ext(p.averages)), 0);
  return { Points: sum((a) => a.pts), Rebounds: sum((a) => a.reb), Assists: sum((a) => a.ast), Steals: sum((a) => a.stl), Blocks: sum((a) => a.blk), "3-pointers made": sum((a) => a.fg3m), Turnovers: sum((a) => a.turnovers),
    FGM: sum((a) => a.fgm), FGA: sum((a) => a.fga), FTM: sum((a) => a.ftm), FTA: sum((a) => a.fta) };
};
const input = (waiver: unknown, extra: Partial<AnalyzeInput> = {}): AnalyzeInput => ({
  league: { teams: S, roster_spots: 11, format: "roto", categories: NINE, standings: rosters.map((r, i) => ({ team: `Team ${i + 1}`, ...(i === 0 ? { me: true } : { roster: r.map((name) => ({ name })) }), totals: totalsOf(r) })) },
  roster: rosters[0]!.map((name) => ({ name })), seed: 3, roto: { sims: 400 }, waiver: waiver as never, ...extra,
});
const run = (i: AnalyzeInput) => analyzeLeague(i, snapshot) as RotoOutput;

// Free agents: the next players by value after the rostered 60, as three sorted lists that overlap.
const fa = byValue.slice(S * 10, S * 10 + 30).map((p) => ({ name: p.name }));
const lists = [
  { by: "Points", window: "last15", players: fa.slice(0, 15) },
  { by: "Rebounds", window: "last15", players: [...fa.slice(10, 25)].reverse() },
  { by: "pct_rostered", players: fa.slice(0, 5) },
];

describe("issue #107: roto waiver reads candidate_lists", () => {
  test("a roto request with only candidate_lists returns ranked moves and the pool", () => {
    const o = run(input({ candidate_lists: lists }));
    const w = o.waiver!;
    expect(w.moves.length).toBeGreaterThan(0);
    for (let i = 1; i < w.moves.length; i++) expect(w.moves[i - 1]!.delta_expected_points).toBeGreaterThanOrEqual(w.moves[i]!.delta_expected_points);
    expect(w.pool).toBeDefined();
    expect(w.pool!.unique).toBe(25);
    expect(w.pool!.simulated).toBe(25);
    expect(w.pool!.sorts).toEqual(["PTS (last 15 days)", "REB (last 15 days)", "percent rostered"]);
    expect(w.scored).toBe(25);
  }, 60000);
  test("lists score the same players as the same names sent as candidates", () => {
    const top = { top: 30 };
    const a = run(input({ candidate_lists: lists, ...top })).waiver!, b = run(input({ candidates: fa.slice(0, 25), ...top })).waiver!;
    const key = (ms: typeof a.moves) => ms.map((m) => `${m.add}|${m.drop}|${m.delta_expected_points}`).sort();
    expect(key(a.moves)).toEqual(key(b.moves));
    expect(a.none_improve).toBe(b.none_improve);
  }, 60000);
  test("a strong free agent in the lists is found: the move raises expected roto points", () => {
    const free = byValue[2]!.name; // a top player, taken off the other rosters below so he is a free agent
    const i = input({ candidate_lists: [{ by: "Points", players: [{ name: free }, ...fa.slice(0, 5)] }] });
    for (const s of i.league.standings!) if (s.roster) s.roster = s.roster.filter((r) => r.name !== free);
    const w = run(i).waiver!;
    expect(w.none_improve).toBe(false);
    expect(w.moves[0]!.delta_expected_points).toBeGreaterThan(0);
    expect(w.moves.find((m) => m.add === free)!.delta_expected_points).toBeGreaterThan(0);
  }, 60000);
  test("tagged Out, user exclusions and players already on your roster are left out", () => {
    const mine = rosters[0]![0]!;
    const o = run(input({ candidate_lists: [{ by: "Points", players: [{ name: fa[0]!.name, injury: "O" }, { name: fa[1]!.name }, { name: fa[2]!.name }, { name: mine }] }] }, { availability: { exclude: [fa[2]!.name] } }));
    const w = o.waiver!;
    expect(w.pool!.dropped.tagged_out).toBe(1);
    expect(w.pool!.dropped.excluded).toBe(1);
    expect(w.moves.map((m) => m.add)).toEqual([fa[1]!.name]);
  }, 60000);
  test("a player whose team has no games left is dropped from the pool", () => {
    const i = input({ candidate_lists: [{ by: "Points", players: fa.slice(0, 4) }] }, { roto: { sims: 400, games_left: Object.fromEntries(TEAMS.map((t) => [t, 40])) } });
    const p0 = snapshot.players.find((p) => p.name === fa[0]!.name)!;
    i.roto!.games_left![p0.team!] = 0;
    // games_left only applies without a day-by-day schedule
    const snap = { ...snapshot, schedule: undefined } as Snapshot;
    const w = (analyzeLeague(i, snap) as RotoOutput).waiver!;
    expect(w.pool!.dropped.no_games_left).toBeGreaterThanOrEqual(1);
    expect(w.moves.some((m) => m.add === fa[0]!.name)).toBe(false);
  }, 60000);
  test("no candidate at all: the card says none were scored, not that no pickup helps", () => {
    const o = run(input({ candidates: [] }));
    expect(o.waiver!.scored).toBe(0);
    expect(o.waiver!.none_improve).toBe(false);
    expect(o.waiver!.card!.none).toMatch(/No free agents were scored/);
    expect(o.waiver!.card!.none).not.toMatch(/No pickup raises/);
    const allOut = run(input({ candidate_lists: [{ by: "Points", players: [{ name: fa[0]!.name, injury: "OUT" }] }] }));
    expect(allOut.waiver!.scored).toBe(0);
    expect(allOut.waiver!.card!.none).toMatch(/No free agents were scored/);
    expect(allOut.waiver!.pool!.dropped.tagged_out).toBe(1);
  }, 60000);
  test("the card still says no pickup helps when candidates were scored and none helps", () => {
    const o = run(input({ candidates: [{ name: byValue[byValue.length - 1]!.name }] }));
    const card = buildRotoWaiverCard(o, "Me");
    expect(o.waiver!.scored).toBe(1);
    if (o.waiver!.none_improve) expect(card.none).toBe("No pickup raises your expected roto points.");
  }, 60000);
});
