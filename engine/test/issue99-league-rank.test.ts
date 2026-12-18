import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderTeamCheckCard } from "../src/card";

/**
 * Issue #99: the team check in a daily-lock league counts the whole active roster with daily lineups (bench players start on
 * days a starter has no game) and ranks it among the real leaguemates, every team counted the same way. Without their rosters,
 * typical teams from simulated drafts are the fallback, fielded the same way, and the output says which. Weekly lock: best N.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const MON = "2026-12-07";
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) {
  const k = i % 7;
  days[addDays(MON, i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${MON}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const N = 14, SPOTS = 13;
const order = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const draft = Array.from({ length: N }, (_, slot) => Array.from({ length: SPOTS }, (_, r) => order[r * N + (r % 2 === 0 ? slot : N - 1 - slot)]!).map((i) => ({ name: fixture[i]!.name })));
const league = (lock: "daily" | "weekly") => ({ teams: N, roster_spots: SPOTS, format: "h2h_each_category" as const, lineup_lock: lock });
const check = (lock: "daily" | "weekly", roster: { name: string }[], others?: { team: string; roster: { name: string }[] }[]) =>
  analyze({ league: league(lock), roster, as_of: MON, team_name: "Mine", matchup: { lineup_slots: 10, weeks: 1000 }, ...(others ? { league_rosters: others } : {}) }, snapshot) as AnalyzeOutput;
const mates = (skip: number) => draft.flatMap((r, i) => (i === skip ? [] : [{ team: `Team ${i + 1}`, roster: r }]));

describe("issue #99: team check among leaguemates", () => {
  test("ranked among the 14 teams: a rank per category, the headline against an average leaguemate, every team's number", () => {
    const o = check("daily", draft[6]!, mates(6));
    const lr = o.league_rank!;
    expect(lr.source).toBe("leaguemates");
    expect(lr.teams).toBe(14);
    expect(lr.lineup).toBe("daily");
    for (const c of lr.categories) { expect(c.rank).toBeGreaterThanOrEqual(1); expect(c.rank).toBeLessThanOrEqual(14); expect(c.percentile).toBeUndefined(); }
    expect(lr.table!.length).toBe(14);
    expect(lr.table!.filter((x) => x.you).length).toBe(1);
    expect(lr.headline.rank).toBe(1 + lr.table!.filter((x) => !x.you && x.value > lr.headline.expected_categories!).length);
    // The league's numbers average out near half the categories.
    const avg = lr.table!.reduce((s, x) => s + x.value, 0) / 14;
    expect(Math.abs(avg - 4.5)).toBeLessThan(0.4);
    // The card shows rank, not percentile, and the headline with the rank.
    const card = o.team_card!;
    expect(card.rows_label).toContain("rank among the 14 teams in your league"); // issue #208: "Per week (...) and rank among ..."
    expect(card.rows.every((r) => / of 14$/.test(r.value))).toBe(true);
    expect(card.headline).toMatchObject({ kind: "league", teams: 14 });
    expect(renderTeamCheckCard(card)).toContain("in your league");
    expect(lr.say).toContain("whole active roster with daily lineups");
  }, 60000);

  test("daily lock: a team with a deep bench ranks above the same top 10 with empty bench spots", () => {
    const full = draft[6]!, top10 = full.slice(0, 10);
    const others = mates(6);
    const withBench = check("daily", full, others).league_rank!;
    const empty = check("daily", top10, others).league_rank!;
    expect(withBench.headline.expected_categories!).toBeGreaterThan(empty.headline.expected_categories!);
    expect(withBench.headline.rank!).toBeLessThanOrEqual(empty.headline.rank!);
    const pts = (x: typeof withBench) => x.categories.find((c) => c.category === "PTS")!;
    expect(pts(withBench).you).toBeGreaterThan(pts(empty).you);
  }, 60000);

  test("weekly lock: every active player counts (issue #209), so bench players add their stats", () => {
    const top10 = draft[6]!.slice(0, 10), others = mates(6);
    const worst = order.slice(-3).map((i) => ({ name: fixture[i]!.name }));
    const a = check("weekly", [...top10, ...worst], others).league_rank!, b = check("weekly", top10, others).league_rank!;
    expect(a.lineup).toBe("weekly");
    const pts = (x: typeof a) => x.categories.find((c) => c.category === "PTS")!.you;
    expect(pts(a)).toBeGreaterThan(pts(b));
  }, 60000);

  test("daily lock without the leaguemates' rosters: typical teams fielded day by day, percentiles, and it says so", () => {
    const o = check("daily", draft[6]!);
    const lr = o.league_rank!;
    expect(lr.source).toBe("simulated");
    for (const c of lr.categories) { expect(c.rank).toBeUndefined(); expect(c.percentile).toBeGreaterThanOrEqual(0); }
    expect(lr.say).toContain("leaguemates' rosters were not read");
    expect(o.team_card!.rows_label).toContain("whole roster, daily lineups");
  }, 60000);

  test("with a stated punt (#98): the headline and the rank are over the kept categories, the overall number beside them", () => {
    const PUNT = ["FT%", "TO"];
    const o = analyze({ league: league("daily"), roster: draft[6]!, as_of: MON, punt: PUNT, league_rosters: mates(6), matchup: { lineup_slots: 10, weeks: 1000 } }, snapshot) as AnalyzeOutput;
    const lr = o.league_rank!, pu = lr.headline.punt!;
    expect(pu).toMatchObject({ punted: PUNT, of: 7 });
    expect(pu.expected_categories!).toBeLessThanOrEqual(7);
    expect(pu.expected_categories!).toBeLessThan(lr.headline.expected_categories!);
    expect(pu.rank).toBe(1 + lr.table!.filter((x) => !x.you && x.punt_value! > pu.expected_categories!).length);
    expect(lr.table!.every((x) => x.punt_value !== undefined)).toBe(true);
    expect(o.punt_view!.league).toMatchObject({ source: "leaguemates", of: 7, rank: pu.rank });
    const hl = o.team_card!.headline as { kind: string; expected: number; total: number; rank: number; overall: { expected: number; total: number; rank: number } };
    expect(hl).toMatchObject({ kind: "league", expected: pu.expected_categories, total: 7, rank: pu.rank, overall: { expected: lr.headline.expected_categories, total: 9, rank: lr.headline.rank } });
    expect(o.team_card!.rows.map((r) => r.name)).not.toContain("FT%");
    expect(o.team_card!.notes.join(" ")).toContain(`${pu.expected_categories!.toFixed(2)} of 7 kept categories`);
    const html = renderTeamCheckCard(o.team_card!);
    expect(html).toContain("of 7");
    expect(html).toContain("Overall");
    // Without a punt: no punt numbers.
    expect(check("daily", draft[6]!, mates(6)).league_rank!.headline.punt).toBeUndefined();
  }, 60000);

  test("weekly lock without rosters: unchanged (no league_rank)", () => {
    expect(check("weekly", draft[6]!).league_rank).toBeUndefined();
  }, 60000);
});
