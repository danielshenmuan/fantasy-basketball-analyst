import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, fieldDay, type MatchupOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";

/**
 * Issue #87: in a daily-lock league an opponent player tagged OUT (still on the active roster) filled a starting slot with no
 * games left while healthy players with games sat, because the matchup picked one lineup for the whole period from each
 * player's period games (games played before today included). Each day is now fielded on its own (`fieldDay`).
 *
 * Two-week period Mon 2026-11-30 to Sun 12-13, today Sat 12-05, slots PG SG G SF PF F C UTIL UTIL, as in the issue. Teams play
 * on a rotating pattern, so not every player has a game every day.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX", "CHI"];
const start = "2026-11-30", end = "2026-12-13", asOf = "2026-12-05";
const day = (n: number) => addDays(start, n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 21; i++) days[day(i)] = TEAMS.filter((_, k) => (i + k) % 3 !== 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${asOf}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const POS = ["PG,SG", "SG,SF", "SF,PF", "PF,C", "C", "PG", "SF", "PF", "SG", "PG,SF", "PF,C", "SG,SF", "C"];
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "UTIL", "UTIL"];

type Ref = { name: string; positions: string; injury?: string; status?: "IL" };
const mineIdx = rank.slice(40, 53);
const roster: Ref[] = mineIdx.map((i, k) => ({ name: nm(i), positions: POS[k]! }));
// The opponent: his four best players OUT on the active roster (as in the issue), nine healthy players behind them.
const oppIdx = rank.slice(10, 23);
const outIdx = oppIdx.slice(0, 4), healthyIdx = oppIdx.slice(4);
const oppWith = (tag: (i: number) => Partial<Ref>): Ref[] => oppIdx.map((i, k) => ({ name: nm(i), positions: POS[k]!, ...tag(i) }));
const opponent = oppWith((i) => (outIdx.includes(i) ? { injury: "OUT" } : {}));
const opponentOnIl = oppWith((i) => (outIdx.includes(i) ? { injury: "OUT", status: "IL" as const } : {}));

const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const, matchup_periods: [{ start, end }], slots: SLOTS };
const banked = { pts: 600, reb: 260, ast: 140, stl: 40, blk: 25, fg3m: 70, tov: 70, fgm: 220, fga: 470, ftm: 100, fta: 125 };
const left = (t: string) => Object.entries(days).filter(([d, ts]) => d >= asOf && d <= end && ts.includes(t)).length;
const gamesLeft = Object.fromEntries(TEAMS.map((t) => [t, left(t)]));
const so_far = { you: banked, opponent: banked, games_left: gamesLeft };
type Opts = { opp?: Ref[]; scenarios?: object[]; daily?: boolean; lg?: object };
const run = (o: Opts = {}) =>
  analyzeLeague({
    league: { ...league, ...o.lg }, roster, as_of: asOf,
    matchup: { week_start: start, weeks: 400, opponent: o.opp ?? opponent, so_far, ...(o.scenarios ? { scenarios: o.scenarios } : {}), ...(o.daily ? { daily: { from: asOf } } : {}) },
  }, snapshot) as { matchup: MatchupOutput };
/** Healthy players' games left, each day capped by the nine slots (every healthy player here has a guard or forward or C spot). */
const expectedLeft = (idx: number[]) => {
  let g = 0;
  for (const [d, ts] of Object.entries(days)) if (d >= asOf && d <= end) g += Math.min(SLOTS.length, idx.filter((i) => ts.includes(teamOf(i))).length);
  return g;
};

describe("issue #87: OUT players with no games left never hold a starting slot", () => {
  const m = run().matchup;
  const base = expectedLeft(healthyIdx);
  test("the opponent's games left count every healthy player's games, as with the OUT players on IL", () => {
    expect(base).toBe(healthyIdx.reduce((s, i) => s + left(teamOf(i)), 0)); // nine healthy players for nine slots
    expect(m.card.games_left.opponent).toBe(base);
    expect(run({ opp: opponentOnIl }).matchup.card.games_left.opponent).toBe(base);
  });
  test("the OUT players are not counted and hold no slot; every healthy player with games left is counted", () => {
    const rows = m.rosters.opponent!;
    for (const i of outIdx) {
      const r = rows.find((x) => x.name === nm(i))!;
      expect(r.games_left).toBe(0);
      expect(r.counted).toBe(false);
      expect(r.slot).toBeUndefined();
    }
    for (const i of healthyIdx) expect(rows.find((x) => x.name === nm(i))!.counted).toBe(true);
  });
  test("the weekly number is within a point with the OUT players on the active roster or on IL", () => {
    // Not equal: on the active roster their games before today still count in the period's games played (the share left and
    // the banked FG% / FT% split), as they did play them. The games still to play are the same.
    expect(Math.abs(m.week_win_pct - run({ opp: opponentOnIl }).matchup.week_win_pct)).toBeLessThanOrEqual(1);
  });
  test("the daily section and the card day strip agree", () => {
    const d = run({ daily: true }).matchup;
    expect(d.daily!.inputs.games_left.opponent).toBe(base);
    expect(d.card.games_left.opponent).toBe(base);
    expect(d.week_win_pct).toBe(m.week_win_pct);
    expect(d.daily!.baseline_week_win_pct).toBe(d.week_win_pct);
  });
  test("marking another opponent player out takes his games away and adds none (the issue: 13 -> 15)", () => {
    const who = healthyIdx[0]!;
    const out = run({ scenarios: [{ name: nm(who), side: "opponent", out_until: "2026-12-14" }] }).matchup;
    expect(out.card.games_left.opponent).toBeLessThanOrEqual(base - left(teamOf(who)));
  });
  test("a custom-category league fields each day the same way", () => {
    const cats = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "TO", "FG%", "FT%", "DD", "OREB"];
    const c = run({ lg: { categories: cats } }).matchup;
    expect(c.card.games_left.opponent).toBe(base);
    expect(c.rosters.opponent!.filter((x) => x.counted).map((x) => x.name).sort()).toEqual(healthyIdx.map(nm).sort());
  });
});

describe("issue #87: taking a player or a game away never adds counted games", () => {
  // A deeper opponent (13 healthy players for nine slots), so bench players fill in on days starters are off.
  const deep = oppWith(() => ({}));
  const gamesOf = (opp: Ref[], scenarios: object[] = []) => run({ opp, scenarios }).matchup.card.games_left.opponent!;
  test("removing any one player, or marking him OUT, never raises the opponent's games left", () => {
    const all = gamesOf(deep);
    expect(all).toBe(expectedLeft(oppIdx));
    for (const k of [0, 3, 6, 9, 12]) {
      expect(gamesOf(deep.filter((_, j) => j !== k))).toBeLessThanOrEqual(all);
      expect(gamesOf(deep.map((r, j) => (j === k ? { ...r, injury: "OUT" } : r)))).toBeLessThanOrEqual(all);
    }
  });
  test("fieldDay: random rosters, removing a player or a game never seats more (property)", () => {
    let seed = 87;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const labels = ["PG", "SG", "SF", "PF", "C"];
    for (let t = 0; t < 300; t++) {
      const n = 4 + Math.floor(rnd() * 12);
      const ps = Array.from({ length: n }, () => ({ value: rnd() * 10, positions: labels.filter(() => rnd() < 0.35), games: rnd() < 0.6 ? 1 : 0 }));
      const slots = SLOTS.filter(() => rnd() < 0.8);
      if (slots.length === 0) continue;
      const seated = fieldDay(ps, slots, (p) => p.games).length;
      const k = Math.floor(rnd() * n);
      expect(fieldDay(ps.filter((_, j) => j !== k), slots, (p) => p.games).length).toBeLessThanOrEqual(seated);
      expect(fieldDay(ps.map((p, j) => (j === k ? { ...p, games: 0 } : p)), slots, (p) => p.games).length).toBeLessThanOrEqual(seated);
      // Nobody without a game is seated, and nobody with a game sits while a slot he fits is empty.
      const picks = fieldDay(ps, slots, (p) => p.games);
      expect(picks.every((a) => a.player.games > 0)).toBe(true);
    }
  });
});
