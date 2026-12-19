import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderTeamCheckCard } from "../src/card";

/**
 * Issue #208: the team check's numbers are an average week, and the card says so. A day with no NBA games (here the 18th day)
 * still belongs to its week: the span is 4 weeks, never "3.9 weeks".
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const MON = "2026-12-07", TUE = "2026-12-08";
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) if (i !== 17) days[addDays(MON, i)] = TEAMS.filter((_, j) => (i + j) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${MON}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const N = 10, SPOTS = 13;
const order = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const draft = Array.from({ length: N }, (_, slot) => Array.from({ length: SPOTS }, (_, r) => order[r * N + (r % 2 === 0 ? slot : N - 1 - slot)]!).map((i) => ({ name: fixture[i]!.name })));
const run = (lock: "daily" | "weekly", rosters = true) => analyze({
  league: { teams: N, roster_spots: SPOTS, format: "h2h_each_category", lineup_lock: lock }, roster: draft[0]!, as_of: TUE, team_name: "Mine",
  matchup: { lineup_slots: 10, weeks: 300 }, ...(rosters ? { league_rosters: draft.slice(1).map((r, i) => ({ team: `T${i + 2}`, roster: r })) } : {}),
}, snapshot) as AnalyzeOutput;

describe("issue #208: per-week numbers with the unit stated", () => {
  test("4 calendar weeks with an empty day: weeks 4, the say sentence says per week, no fractional window", () => {
    const lr = run("weekly").league_rank!;
    expect(lr.weeks).toBe(4);
    expect(lr.unit).toBe("per_week");
    expect(lr.say).toContain("next 4 weeks");
    expect(lr.say).toContain("Every number is per week");
    expect(lr.say).not.toMatch(/\d\.\d weeks/);
  }, 60000);

  test("weekly lock: PTS a week is the 4 weeks' points divided by 4 (all 13 players' games, bench included)", () => {
    const lr = run("weekly").league_rank!;
    const games = (team: string) => Object.values(days).filter((d) => d.includes(team)).length;
    let pts = 0;
    for (const r of draft[0]!) {
      const p = snapshot.players.find((x) => x.name === r.name)!;
      pts += p.seasons[0]!.averages.pts * games(p.team!);
    }
    const you = lr.categories.find((c) => c.category === "PTS")!.you;
    // Rest-of-season form can differ a little from the season line; the divisor is what matters: 4 weeks, not 27/7.
    expect(Math.abs(you - pts / 4) / (pts / 4)).toBeLessThan(0.15);
    expect(Math.abs(you - pts / (27 / 7)) / (pts / 4)).toBeGreaterThan(Math.abs(you - pts / 4) / (pts / 4));
  }, 60000);

  test("the card shows each category's week next to its rank, and says per week", () => {
    const o = run("daily");
    const card = o.team_card!;
    expect(card.rows_label).toContain("Per week (average week, next 4 weeks)");
    const pts = card.rows.find((r) => r.name === "PTS")!.value, fg = card.rows.find((r) => r.name === "FG%")!.value;
    expect(pts).toMatch(/^\d+\.\d\/wk · \d+(st|nd|rd|th) of 10$/);
    expect(fg).toMatch(/^\d{2}\.\d% · \d+(st|nd|rd|th) of 10$/);
    expect(renderTeamCheckCard(card)).toContain("/wk");
  }, 60000);

  test("simulated fallback (daily, no rosters): per week beside the percentile", () => {
    const card = run("daily", false).team_card!;
    expect(card.rows_label).toContain("Per week");
    expect(card.rows.find((r) => r.name === "REB")!.value).toMatch(/\/wk · \d+(st|nd|rd|th) pct$/);
  }, 60000);
});
