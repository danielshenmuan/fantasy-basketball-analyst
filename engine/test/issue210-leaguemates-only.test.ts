import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";

/**
 * Issue #209: the team check counts every player, bench included, not only the best lineup. A made-up roster whose 11th to
 * Without their rosters the percentiles stay, labelled as simulated.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const MON = "2026-12-07", TUE = "2026-12-08";
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) days[addDays(MON, i)] = TEAMS.filter((_, j) => (i + j) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${MON}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const N = 12, SPOTS = 13;
const order = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const draft = Array.from({ length: N }, (_, slot) => Array.from({ length: SPOTS }, (_, r) => order[r * N + (r % 2 === 0 ? slot : N - 1 - slot)]!).map((i) => ({ name: fixture[i]!.name })));
const mates = draft.slice(1).map((r, i) => ({ team: `Team ${i + 2}`, roster: r }));
const roster = [...draft[0]!.slice(0, 12), { name: draft[0]![12]!.name, status: "IL" as const, return_date: "2026-12-14" }];
const go = (opts: { rosters: boolean; punt?: string[]; lock?: "daily" | "weekly" }) => analyze({
  league: { teams: N, roster_spots: SPOTS, format: "h2h_each_category", lineup_lock: opts.lock ?? "daily" }, roster, as_of: TUE, team_name: "Mine",
  matchup: { lineup_slots: 10, weeks: 300 }, ...(opts.punt ? { punt: opts.punt } : {}), ...(opts.rosters ? { league_rosters: mates } : {}),
}, snapshot) as AnalyzeOutput;

describe("issue #210: compare only to real leaguemates", () => {
  test("leaguemates read: ranks only; no percentiles, no typical week, no benchmark wording", () => {
    const o = go({ rosters: true });
    expect(o.league_rank!.source).toBe("leaguemates");
    for (const k of ["ranking", "percentile_basis", "categories", "matchup"] as const) expect(o[k]).toBeUndefined();
    expect(o.assumptions.some((a) => /simulated|percentile|Benchmark/i.test(a))).toBe(false);
    expect(o.assumptions).toContain(o.league_rank!.say);
    expect(o.team_card!.rows.every((r) => / of 12$/.test(r.value))).toBe(true);
    expect(o.team_card!.headline).toMatchObject({ kind: "league", teams: 12 });
    const il = o.players.find((p) => p.status === "IL")!;
    expect(il.note).toBe("On IL: the league rank counts him from Dec 14 (return date given).");
  }, 60000);

  test("with a punt: the kept-category view against leaguemates only", () => {
    const o = go({ rosters: true, punt: ["FT%"] });
    expect(o.punt_view!.ranking).toBeUndefined();
    expect(o.punt_view!.week).toBeUndefined();
    expect(o.punt_view!.league).toMatchObject({ source: "leaguemates", of: 8 });
    expect(o.assumptions.some((a) => a.includes("against your leaguemates"))).toBe(true);
  }, 60000);

  test("no rosters (weekly lock): the simulated percentiles stay, labelled as simulated drafts", () => {
    const o = go({ rosters: false, lock: "weekly" });
    expect(o.league_rank).toBeUndefined();
    expect(o.ranking!.length).toBe(9);
    expect(o.percentile_basis!.say).toContain("simulated");
    expect(o.team_card!.rows_label).toContain("simulated");
  }, 60000);
});
