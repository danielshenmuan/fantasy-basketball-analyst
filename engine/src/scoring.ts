import { CATEGORIES, type Category } from "./types";

/**
 * Fantasy Value and Fantasy Ranking (issue #127, ADR 0006; Daniel, 2026-12-11).
 *
 * FANTASY VALUE (FV) = sum over the nine categories of weight x category z. One fixed table of weights, below. FV powers
 * every analysis (matchups, team check, trades, waivers, draft help) and, on one game's line, the per-game fantasy score
 * (`z_score` in nba_api). It is NEVER used to rank players: that is the Fantasy Ranking.
 *
 * FANTASY RANKING (FR) = FV with the player's worst weighted category dropped ("Minus 1"; turnovers can be the one).
 * Backward-looking only: the games inside a window, no last-season blend (rank.ts).
 *
 * The weights are the measured skill-vs-luck weights of the 2025-26 pool (spread between players over the square root of
 * spread^2 + weekly luck^2, analysis/durant-backtest), rounded to one decimal, with STL and TO set to 0.7 by Daniel.
 */
export const FV_WEIGHTS: Readonly<Record<Category, number>> = {
  PTS: 1, REB: 1, AST: 1, "3PM": 0.9, BLK: 0.9, STL: 0.7, "FG%": 0.7, "FT%": 0.7, TO: 0.7,
};

export const FV_METHOD = "Fantasy Value: 9-cat z x fixed weights (PTS/REB/AST 1, 3PM/BLK 0.9, STL/FG%/FT%/TO 0.7)";
export const FR_METHOD = "Fantasy Ranking: Fantasy Value minus the worst weighted category, games in the window only";

/** The weight of any category code: the table for the nine, 1 for categories outside it (custom-category leagues). */
export const fvWeight = (code: string): number => (FV_WEIGHTS as Record<string, number>)[code] ?? 1;

/** Each category's weighted z (what it adds to FV). */
export function contributions(z: Record<Category, number>): Record<Category, number> {
  return Object.fromEntries(CATEGORIES.map((c) => [c, FV_WEIGHTS[c] * z[c] + 0])) as Record<Category, number>;
}

/** Fantasy Value from category z-scores (TO already negated). */
export function fantasyValueOf(z: Record<Category, number>): number {
  let t = 0;
  for (const c of CATEGORIES) t += FV_WEIGHTS[c] * z[c];
  return t + 0;
}

/** Fantasy Ranking score: FV minus the lowest weighted category, and which category that was. */
export function fantasyRankingOf(z: Record<Category, number>): { score: number; dropped: Category } {
  const k = contributions(z);
  let dropped: Category = CATEGORIES[0];
  for (const c of CATEGORIES) if (k[c] < k[dropped]) dropped = c;
  return { score: fantasyValueOf(z) - k[dropped] + 0, dropped };
}

/** Minus 1 over any list of weighted contributions (custom-category leagues, draft help). */
export function minusOne(contrib: number[]): number {
  if (contrib.length === 0) return 0;
  return contrib.reduce((s, x) => s + x, 0) - Math.min(...contrib) + 0;
}
