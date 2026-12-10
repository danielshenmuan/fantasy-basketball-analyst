import { CATEGORIES, type Category, type LeagueBaselines, type PlayerSeason, type SeasonAverages } from "./types";
import { DEFAULT_WEEK_GAMES, LUCK_REFERENCE_SLOTS } from "./matchup";
import {
  baseOf, buildAnyBaseline, categoryDefinition, neededStats, STANDARD_NINE, type Baseline, type BaseKey, type PlayerBase,
} from "./anycat";
import { BASE_LUCK_CORRELATION, BASE_LUCK_SHARE, LUCK_STATS, type LuckStat } from "./lucktable";

/**
 * ONE scoring formula (issue #127, ADR 0006): the player ranking value, the nightly rankings table (nba_api), the per-game
 * fantasy score and draft help's shortlist all weight each category's z-score by the measured weights below and sum.
 * Decided by Daniel 2026-12-10: measured weights, all nine categories, no "Minus 1" (it cost about 9 points of H2H matchup
 * win rate on top of these weights in the back-test; measured weights alone gained about 13 over equal weights).
 */
export const SCORING_METHOD = "9cat z, measured skill-vs-luck weights, all nine categories";

/**
 * Measured category weights (G-score style): weight = between-player spread / sqrt(spread^2 + luck^2), both per player per
 * game, the strongest category = 1. Luck: a typical team (13 average pool players, 3.4 games each) gets the engine's measured
 * base-stat luck (share x total, correlated); a counting category's luck is the sum of its parts', a ratio's by the delta
 * method; spread over 13 independent players gives the per-player figure. Double- and triple-doubles: binomial per game.
 */
export function measuredWeights(codes: string[], pool: PlayerBase[], bl: Baseline): Record<string, number> {
  const n = LUCK_REFERENCE_SLOTS, g = DEFAULT_WEEK_GAMES;
  const meanBase = {} as Record<BaseKey, number>;
  for (const k of Object.keys(pool[0]!) as BaseKey[]) meanBase[k] = pool.reduce((s, p) => s + p[k], 0) / pool.length;
  const T = (k: BaseKey) => meanBase[k] * n * g;
  const idx = new Map<string, number>(LUCK_STATS.map((s, i) => [s, i]));
  const sd = (k: BaseKey) => (idx.has(k) ? BASE_LUCK_SHARE[k as LuckStat] * T(k) : 0);
  const cov = (a: BaseKey, b: BaseKey): number => {
    if (a === "dd" || a === "td") return a === b ? n * g * meanBase[a] * (1 - meanBase[a]) : 0;
    if (b === "dd" || b === "td") return 0;
    return sd(a) * sd(b) * BASE_LUCK_CORRELATION[idx.get(a)!]![idx.get(b)!]!;
  };
  type Lin = Partial<Record<BaseKey, number>>;
  const covLin = (x: Lin, y: Lin) => {
    let s = 0;
    for (const [a, wa] of Object.entries(x) as [BaseKey, number][]) for (const [b, wb] of Object.entries(y) as [BaseKey, number][]) s += wa * wb * cov(a, b);
    return s;
  };
  const linT = (x: Lin) => (Object.entries(x) as [BaseKey, number][]).reduce((s, [k, w]) => s + w * T(k), 0);
  const raw: Record<string, number> = {};
  for (const c of codes) {
    const d = categoryDefinition(c);
    let teamSd: number, perPlayer: number;
    if (!d.den) {
      teamSd = Math.sqrt(Math.max(0, covLin(d.num, d.num)));
      perPlayer = teamSd / (Math.sqrt(n) * g);
    } else {
      const N = linT(d.num), D = linT(d.den);
      const r = D > 0 ? N / D : 0;
      const v = D > 0 ? (covLin(d.num, d.num) - 2 * r * covLin(d.num, d.den) + r * r * covLin(d.den, d.den)) / (D * D) : 0;
      perPlayer = Math.sqrt(Math.max(0, v)) * D / (Math.sqrt(n) * g);
    }
    const sb = bl[c]!.std;
    raw[c] = sb / Math.sqrt(sb * sb + perPlayer * perPlayer);
  }
  const top = Math.max(...Object.values(raw));
  return Object.fromEntries(codes.map((c) => [c, raw[c]! / top]));
}

/** League-typical offensive share of rebounds, used only for data files without oreb / dreb (REB's luck is the sum of both). */
const OREB_SHARE = 0.23;
function withRebSplit(a: SeasonAverages): SeasonAverages {
  return a.oreb !== undefined && a.dreb !== undefined ? a : { ...a, oreb: a.reb * OREB_SHARE, dreb: a.reb * (1 - OREB_SHARE) };
}

/**
 * The nine-category measured weights of one season pool (the top `poolSize` by minutes, as buildBaseline picks them).
 * Same function as draft help (measuredWeights), on season lines instead of rest-of-season estimates.
 */
export function poolWeights(players: PlayerSeason[], poolSize: number): Record<Category, number> {
  const codes = [...STANDARD_NINE];
  const needed = neededStats(codes);
  const pool = [...players].sort((a, b) => b.gp * b.mpg - a.gp * a.mpg).slice(0, poolSize)
    .map((p) => ({ base: baseOf(withRebSplit({ ...p.averages, min: p.averages.min ?? p.mpg }), needed), gp: p.gp, mpg: p.mpg }));
  if (pool.length === 0) throw new Error("poolWeights: no players");
  return measuredWeights(codes, pool.map((p) => p.base), buildAnyBaseline(pool, codes, poolSize)) as Record<Category, number>;
}

/**
 * Used only where no pool is at hand (fantasyValue on a bare baseline row, e.g. the API's): the bundled snapshot's
 * 2025-26 pool, 12 x 13. Every analysis and the rankings use the weights of their own baseline (leagueBaseline).
 */
export const FALLBACK_WEIGHTS: Readonly<Record<Category, number>> = {
  PTS: 0.97, REB: 0.961, AST: 1, STL: 0.568, BLK: 0.841, "3PM": 0.851, "FG%": 0.574, "FT%": 0.601, TO: 0.82,
};

/** The weights that go with a baseline: its own measured weights, else the fallback set. */
export function weightsOf(b: LeagueBaselines): Record<Category, number> {
  return b.weights ?? { ...FALLBACK_WEIGHTS };
}

/** The one value: sum of weight x z over the nine categories (z already "higher is better", TO negated). */
export function rankingValue(z: Record<Category, number>, weights: Record<Category, number>): number {
  let t = 0;
  for (const c of CATEGORIES) t += weights[c] * z[c];
  return t + 0;
}
