import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";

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


/**
 * Issue #213 (Daniel's decision): waiver and streaming use this week's exact opponent and the league's real teams, never
 * simulated typical opponents. With the leaguemates' rosters (`league_rosters`), the moves' weeks are scored against them,
 * the drop's season check too. Fixture as issue #107's: six teams.
 */
const fa = byValue.slice(S * 10, S * 10 + 12).map((p) => ({ name: p.name }));
const mates = rosters.slice(1).map((r, i) => ({ team: `Team ${i + 2}`, roster: r.map((name) => ({ name })) }));
const h2h = (extra: Partial<AnalyzeInput>) => analyze({ league: { teams: S, roster_spots: 11, categories: NINE }, roster: rosters[0]!.map((name) => ({ name })), as_of: "2026-11-16", seed: 3, waiver: { candidates: fa, top: 20, weeks: 600, adds_left: 2 } as never, ...extra } as AnalyzeInput, snapshot);

describe("issue #213: waiver against the real leaguemates", () => {
  test("with league_rosters the assumptions name the leaguemates, not typical opponents", () => {
    const w = h2h({ league_rosters: mates } as never).waiver!;
    const a = w.assumptions.join(" ");
    expect(a).toContain("against your 5 leaguemates' real rosters");
    expect(a).not.toContain("typical opponents");
  }, 120000);
  test("any-category league with daily lineups: no assumption says typical opponents once the leaguemates are read", () => {
    const ELEVEN = ["MIN", "FG%", "FT%", "3PTM", "PTS", "REB", "AST", "ST", "BLK", "TO", "PF"];
    const league = { teams: S, roster_spots: 11, categories: ELEVEN, format: "h2h_each_category", lineup_lock: "daily" };
    // The any-category path (eleven categories, so not the standard nine) builds its own move assumptions.
    const any = (extra: object) => (analyzeLeague({ league, roster: rosters[0]!.map((name) => ({ name })), as_of: "2026-11-16", seed: 3, waiver: { candidates: fa, top: 20, weeks: 600, adds_left: 2 }, ...extra } as never, snapshot) as { waiver: { assumptions: string[] } }).waiver;
    const w = any({ league_rosters: mates });
    expect(w.assumptions.join(" ")).toContain("against your 5 leaguemates' real rosters");
    expect(w.assumptions.some((x) => /typical opponents/i.test(x))).toBe(false);
    expect(any({}).assumptions.join(" ")).toContain("Typical opponents are fielded the same way");
  }, 180000);
  test("the numbers are measured against those teams: a different league gives different numbers", () => {
    const real = h2h({ league_rosters: mates } as never).waiver!, typical = h2h({}).waiver!;
    expect(typical.assumptions.join(" ")).toContain("typical opponents");
    expect(real.baseline_week_win_pct === typical.baseline_week_win_pct && JSON.stringify(real.moves.map((m) => m.delta_points)) === JSON.stringify(typical.moves.map((m) => m.delta_points))).toBe(false);
    // Weaker leaguemates (their best players taken off): your week win chance rises.
    const weak = mates.map((t) => ({ ...t, roster: t.roster.slice(4) }));
    expect(h2h({ league_rosters: weak } as never).waiver!.baseline_week_win_pct).toBeGreaterThan(real.baseline_week_win_pct);
  }, 180000);
  test("an IL or out-for-season leaguemate is left out of his team", () => {
    const withIl = mates.map((t) => ({ ...t, roster: t.roster.map((p, i) => (i < 3 ? { ...p, status: "IL" } : p)) }));
    const weak = mates.map((t) => ({ ...t, roster: t.roster.slice(3) }));
    expect(h2h({ league_rosters: withIl } as never).waiver!.baseline_week_win_pct).toBe(h2h({ league_rosters: weak } as never).waiver!.baseline_week_win_pct);
  }, 180000);
});
