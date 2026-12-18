import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";

/**
 * Issue #209: the team check counts every player, bench included, not only the best lineup. A made-up roster whose 11th to
 * 13th players change: the percentiles and the weekly-lock league rank move with them.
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
// The same first 10; the 11th-13th are either strong (next-best undrafted scorers) or the weakest players in the data.
const top10 = draft[0]!.slice(0, 10);
const strong = order.slice(N * SPOTS, N * SPOTS + 3).map((i) => ({ name: fixture[i]!.name }));
const weak = order.slice(-3).map((i) => ({ name: fixture[i]!.name }));
const run = (bench: { name: string }[], rosters = true) => analyze({
  league: { teams: N, roster_spots: SPOTS, format: "h2h_each_category", lineup_lock: "weekly" }, roster: [...top10, ...bench], as_of: TUE, team_name: "Mine",
  matchup: { lineup_slots: 10, weeks: 500 }, ...(rosters ? { league_rosters: mates } : {}),
}, snapshot) as AnalyzeOutput;
const pct = (o: AnalyzeOutput, c: string) => o.ranking.find((r) => r.category === c)!.percentile;

describe("issue #209: count every player", () => {
  test("bench players move the percentiles; nobody is noted as bench, not counted", () => {
    const a = run(strong, false), b = run(weak, false);
    expect(pct(a, "PTS")).toBeGreaterThan(pct(b, "PTS"));
    expect(a.players.every((p) => p.counted)).toBe(true);
    expect(a.players.some((p) => p.note.includes("Bench"))).toBe(false);
    expect(a.percentile_basis.counted).toContain("all 13 of your active players, bench included");
    expect(a.percentile_basis.excluded_bench).toBeUndefined();
  }, 60000);

  test("weekly-lock league rank counts the 11th-13th players", () => {
    const a = run(strong), b = run(weak);
    const pts = (o: AnalyzeOutput) => o.league_rank!.categories.find((c) => c.category === "PTS")!;
    expect(pts(a).you).toBeGreaterThan(pts(b).you);
    expect(pts(a).rank!).toBeLessThan(pts(b).rank!);
    expect(a.league_rank!.headline.expected_categories!).toBeGreaterThan(b.league_rank!.headline.expected_categories!);
    expect(a.league_rank!.say).toContain("bench included");
    expect(a.team_card!.rows_label).toContain("whole roster");
  }, 60000);
});
