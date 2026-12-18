import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { rookieAverageUntil, rookieRuleFor } from "../src/recent";

/**
 * Issue #212 (Daniel, Dec 18): a rookie counts as last season's average player (the mean per-game line of last season's
 * players) for the first 2 fantasy weeks, then his own games fade in on the #211 schedule.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const START = "2026-10-20"; // a Tuesday: fantasy week 1 is Oct 19-25, week 2 Oct 26 - Nov 1
const days: Record<string, string[]> = {};
for (let i = 0; i < 49; i++) days[addDays("2026-10-19", i)] = TEAMS.filter((_, j) => (i + j) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const hot = { ...ext(fixture[0]!.averages), pts: 30, reb: 10, ast: 8, stl: 2, blk: 1.5, fg3m: 3, turnovers: 2, fga: 20, fgm: 10, fta: 8, ftm: 7, fg_pct: 0.5, ft_pct: 0.875 };
const ROOKIE = "Hot Rookie";
const snapAt = (games: number): Snapshot => ({
  version: 1, generated_at: "2026-11-10T12:00:00Z", reference_season: "2025-26",
  players: [
    ...fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
    { id: -212, name: ROOKIE, team: "BOS", seasons: games ? [{ season: "2026-27", gp: games, mpg: 34, averages: hot }] : [] },
  ],
  schedule: { source: "test", days },
});
const N = 10, SPOTS = 13;
const order = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const draft = Array.from({ length: N }, (_, slot) => Array.from({ length: SPOTS }, (_, r) => order[r * N + (r % 2 === 0 ? slot : N - 1 - slot)]!).map((i) => ({ name: fixture[i]!.name })));
const mine = [...draft[0]!.slice(0, 12), { name: ROOKIE }];
const run = (asOf: string, games: number, start: string | undefined = START) => analyze({
  league: { teams: N, roster_spots: SPOTS, format: "h2h_each_category", lineup_lock: "daily", ...(start ? { season_start: start } : {}) },
  roster: mine, as_of: asOf, team_name: "Mine", league_rosters: draft.slice(1).map((r, i) => ({ team: `T${i + 2}`, roster: r })),
}, snapAt(games)) as AnalyzeOutput;

describe("issue #212: rookies", () => {
  test("week 2 ends on the Sunday after the week holding the league's first day", () => {
    expect(rookieAverageUntil(START)).toBe("2026-11-01");
    expect(rookieAverageUntil("2026-10-19")).toBe("2026-11-01");
    expect(rookieAverageUntil("2026-10-25")).toBe("2026-11-01");
  });

  test("the average player: the mean per-game line of last season's players with 20+ games", () => {
    const snap = snapAt(0);
    const rule = rookieRuleFor(snap.players, "2025-26", "2026-10-28", START)!;
    const lines = fixture.filter((p) => p.gp >= 20 && p.mpg > 0);
    expect(rule.players).toBe(lines.length);
    expect(rule.prior.pts).toBeCloseTo(lines.reduce((t, p) => t + p.averages.pts, 0) / lines.length, 10);
    expect(rule.averageUntil).toBe("2026-11-01");
  });

  test("first 2 weeks: counted as the average player whatever his games show; the card names him and the day", () => {
    const o = run("2026-10-28", 4);
    const p = o.players.find((x) => x.name === ROOKIE)!;
    expect(p.note).toBe("Rookie: counted as last season's average player until Nov 1, then his own games fade in.");
    expect(o.team_card!.notes).toContain(`Rookie counted as last season's average player until Nov 1: ${ROOKIE}.`);
    // Counted in the league rank too (with no completed season and 4 games he used to be left out).
    expect(o.league_rank!.left_out ?? []).toEqual([]);
    const sameAsZero = run("2026-10-28", 0);
    expect(o.league_rank!.categories.find((c) => c.category === "PTS")!.you).toBeCloseTo(sameAsZero.league_rank!.categories.find((c) => c.category === "PTS")!.you, 6);
  }, 60000);

  test("after week 2: his games fade in (12 games: 12/15 of his points)", () => {
    const o = run("2026-11-10", 12);
    const p = o.players.find((x) => x.name === ROOKIE)!;
    expect(p.note).toContain("Rookie: his 12 games fade in");
    expect(o.team_card!.notes.some((n) => n.startsWith("Rookie"))).toBe(false);
    const avg = run("2026-10-28", 12);
    const pts = (x: AnalyzeOutput) => x.league_rank!.categories.find((c) => c.category === "PTS")!.you;
    expect(pts(o)).toBeGreaterThan(pts(avg));
  }, 60000);

  test("no league start date: no 2-week average, only the fade", () => {
    const o = run("2026-10-28", 4, "");
    expect(o.players.find((x) => x.name === ROOKIE)!.note).toContain("his 4 games fade in");
  }, 60000);
});
