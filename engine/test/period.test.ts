import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, mergeIntoPeriods, periodLuck, scheduleWeeks, simulateWeeks, type AnalyzeInput, type AnyAnalyzeOutput, type PlayerSeason, type Snapshot, type WeeklyTotals } from "../src";

// Issue #43: two-week matchup periods (NBA Cup knockout week, All-Star week). Period Mon 2026-11-30 to Sun 2026-12-13, read Thu Dec 3.
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => new Date(Date.UTC(2026, 10, 30 + n)).toISOString().slice(0, 10);
const days: Record<string, string[]> = {};
for (let i = 0; i < 14; i++) days[day(i)] = TEAMS.filter((t, k) => (i + k) % 2 === 0 && !(i === 8 && k < 2));
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, (a.reb * a.pts) / 400), td_rate: a.ast > 7 ? 0.05 : 0 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-12-03T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  // Two Cup knockout games on Dec 8 with teams still to be announced.
  schedule: { source: "test", days, tbd_days: { [day(8)]: 2 } },
};
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const nm = (i: number) => fixture[i]!.name;
const mine = rank.filter((_, k) => k % 2 === 0).slice(0, 13).map((i) => ({ name: nm(i) }));
const theirs = rank.filter((_, k) => k % 2 === 1).slice(0, 13).map((i) => ({ name: nm(i) }));
const league = { teams: 12, roster_spots: 13, lineup_slots: 10, lineup_lock: "daily" as const };
// Games left from Dec 3 (the as_of) to Dec 13, by team.
const gamesLeft: Record<string, number> = {};
for (let i = 3; i < 14; i++) for (const t of days[day(i)]!) gamesLeft[t] = (gamesLeft[t] ?? 0) + 1;
const banked = (k: number) => ({ pts: 380 * k, reb: 150 * k, ast: 90 * k, stl: 26 * k, blk: 16 * k, fg3m: 44 * k, tov: 50 * k, fgm: 140 * k, fga: 300 * k, ftm: 60 * k, fta: 76 * k });
const input = (matchup: Partial<NonNullable<AnalyzeInput["matchup"]>> = {}, lg: Partial<AnalyzeInput["league"]> = {}): AnalyzeInput => ({
  league: { ...league, ...lg }, roster: mine, as_of: day(3), seed: 3,
  matchup: { week_start: day(0), weeks: 3000, lineup_slots: 10, opponent: theirs, so_far: { you: banked(1), opponent: banked(1), games_left: gamesLeft }, daily: { from: day(3) }, ...matchup },
});

describe("a 14-day matchup period (#43)", () => {
  const out = analyzeLeague(input({ period_end: day(13) }), snapshot).matchup!;
  test("weekly and daily both cover Nov 30 to Dec 13, and the share left is the period's", () => {
    expect(out.matchup_period).toEqual({ start: day(0), end: day(13), days: 14 });
    expect(out.daily!.days[0]).toBe(day(3));
    expect(out.daily!.days[out.daily!.days.length - 1]).toBe(day(13));
    expect(out.daily!.days.length).toBe(11);
    // The matchup card's day strip and period cover all fourteen days.
    expect(out.card.days.length).toBe(14);
    expect(out.card.days[13]!.date).toBe(day(13));
    // Each player's games are the whole period's: 7 for every team, 6 for BOS (no game on Dec 8, a TBD day).
    for (const r of out.rosters.you) expect(r.games).toBe(r.team === "BOS" ? 6 : 7);
    // Weekly share left: lineup games left / lineup games in the period, about 11 of 14 days.
    const share = Number(out.assumptions.find((a) => a.includes("is under way"))!.match(/has (\d+)% of its period left/)![1]);
    expect(share).toBeGreaterThan(70);
    expect(share).toBeLessThan(85);
    expect(Math.abs(out.daily!.share_left * 100 - share)).toBeLessThanOrEqual(8);
    // Weekly and daily are consistent (same period, same banked stats).
    expect(Math.abs(out.week_win_pct - out.daily!.baseline_week_win_pct)).toBeLessThanOrEqual(12);
  });
  test("the league card's matchup_periods gives the same answer as period_end", () => {
    const viaCard = analyzeLeague(input({}, { matchup_periods: [{ start: day(0), end: day(13) }] }), snapshot).matchup!;
    expect(viaCard.week_win_pct).toBe(out.week_win_pct);
    expect(viaCard.daily!.baseline_week_win_pct).toBe(out.daily!.baseline_week_win_pct);
    // A week_start inside the period moves to the period's start.
    const mid = analyzeLeague(input({ week_start: day(7) }, { matchup_periods: [{ start: day(0), end: day(13) }] }), snapshot).matchup!;
    expect(mid.matchup_period?.start).toBe(day(0));
  });
  test("the TBD Cup games in the period are said first, with how they are counted", () => {
    expect(out.assumptions[0]).toContain("2 game slot(s) in this matchup period");
    expect(out.assumptions[0]).toContain("counted for nobody");
    expect(out.schedule_incomplete).toBe(true);
  });
  test("luck is scaled for the period, measured, and the output says so", () => {
    expect(periodLuck(1)).toBe(1);
    expect(periodLuck(2)).toBeCloseTo(Math.SQRT1_2, 10);
    expect(out.assumptions.some((a) => a.includes("1 / sqrt(2 weeks)") && a.includes("measured on 2025-26"))).toBe(true);
    // Less luck over the longer period: the better side wins more often on the same expected totals.
    const t = (k: number): WeeklyTotals => ({ pts: 900 * k, reb: 360 * k, ast: 200 * k, stl: 60 * k, blk: 40 * k, fg3m: 100 * k, tov: 110 / k, fgm: 330 * k, fga: 700, ftm: 150 * k, fta: 190 });
    const one = simulateWeeks(t(1.03), [t(1)], { weeks: 4000, seed: 2 }).weekWin;
    const two = simulateWeeks(t(1.03), [t(1)], { weeks: 4000, seed: 2, periodWeeks: 2 }).weekWin;
    expect(two).toBeGreaterThan(one);
  });
  test("games_left up to the period's length is accepted; more than that is refused", () => {
    expect(() => analyzeLeague(input({ period_end: day(13), so_far: { you: banked(0), opponent: banked(0), games_left: { BOS: 9 } } }), snapshot)).not.toThrow();
    expect(() => analyzeLeague(input({ so_far: { you: banked(0), opponent: banked(0), games_left: { BOS: 9 } } }), snapshot)).toThrow(/0 to 7/);
    expect(() => analyzeLeague(input({ period_end: day(13), so_far: { you: banked(0), opponent: banked(0), games_left: { BOS: 15 } } }), snapshot)).toThrow(/0 to 14/);
  });
  test("points leagues use the whole period too", () => {
    const so_far = { you: { ...banked(1), points: 900 }, opponent: { ...banked(1), points: 880 }, games_left: gamesLeft };
    const pts = analyzeLeague({ ...input({ period_end: day(13), so_far }), league: { ...league, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 } } }, snapshot) as AnyAnalyzeOutput;
    const m = pts.matchup!;
    expect(m.matchup_period?.days).toBe(14);
    expect(m.daily!.days[m.daily!.days.length - 1]).toBe(day(13));
    expect(m.assumptions[0]).toContain("counted for nobody");
  });
  test("waiver horizon: the period is one matchup with all its games", () => {
    const fa = rank.slice(40, 46).map((i) => ({ name: nm(i) }));
    const w = analyzeLeague({ league: { ...league, matchup_periods: [{ start: day(0), end: day(13) }] }, roster: mine, seed: 1, waiver: { candidates: fa, weeks: 400, horizon_weeks: 1 } }, snapshot).waiver!;
    expect(w.weeks_used).toEqual([day(0)]);
    expect(w.assumptions.join(" ")).toContain("2026-11-30 to 2026-12-13");
  });
});

describe("one-week leagues are unchanged (#43)", () => {
  test("no period: the week ends on Sunday Dec 6, as before", () => {
    const o = analyzeLeague(input({ so_far: undefined, daily: undefined }), snapshot).matchup!;
    expect(o.matchup_period).toBeUndefined();
    const listed = analyzeLeague(input({ so_far: undefined, daily: undefined }, { matchup_periods: [{ start: "2027-02-08", end: "2027-02-21" }] }), snapshot).matchup!;
    expect(listed.week_win_pct).toBe(o.week_win_pct);
    expect(listed.rosters).toEqual(o.rosters);
  });
  test("merging weeks leaves ordinary weeks as they are", () => {
    const weeks = scheduleWeeks(snapshot);
    expect(mergeIntoPeriods(weeks, []).map((w) => [w.start, w.weeks])).toEqual(weeks.map((w) => [w.start, 1]));
    const merged = mergeIntoPeriods(weeks, [{ start: day(0), end: day(13) }]);
    expect(merged.length).toBe(1);
    expect(merged[0]!.games.LAL).toBe(7);
    expect(merged[0]!.tbd_slots).toBe(2);
  });
});
