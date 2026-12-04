import { DEFAULT_TIE_VALUE, type EachCategory, type EachCategoryResult } from "./matchup";

/**
 * Head-to-head category leagues come in two formats (issue #51):
 * - "h2h_each_category" (Yahoo "Head-to-Head - Categories", ESPN H2H_CATEGORY): every category is its own win, loss or tie in the
 *   standings. Moves are ranked by the change in expected categories won.
 * - "h2h_one_win" (Yahoo "Head-to-Head - One Win", ESPN H2H_MOST_CATEGORIES): the week is one win for whoever takes more categories.
 *   Moves are ranked by the week win chance.
 * "points" and "roto" are the other two league formats. "h2h" (older cards) and no format at all mean one win, with a warning.
 */
export const SCORING_FORMATS = ["h2h_each_category", "h2h_one_win", "points", "roto"] as const;
export type ScoringFormat = (typeof SCORING_FORMATS)[number];

/** The warning when a category league does not say which head-to-head format it plays. It changes what the numbers mean. */
export const FORMAT_ASSUMED_NOTE =
  'Scoring format not set: assumed one win per week (Yahoo "Head-to-Head - One Win", ESPN "Most categories"). If every category counts in your standings (Yahoo "Head-to-Head - Categories", records like 24-29-1), set format "h2h_each_category" on the league card and ask again.';

export interface FormatChoice {
  /** Set for each-category leagues: what a tied category is worth. */
  each?: EachCategory;
  /** The warning to show when the format was assumed. */
  note?: string;
}

/** The head-to-head format of a league request. Throws, in plain words, on a value that does not fit the league. */
export function formatOf(league: { format?: string; scoring?: unknown; tie_value?: number }): FormatChoice {
  const f = league.format;
  if (f !== undefined && f !== "h2h" && !(SCORING_FORMATS as readonly string[]).includes(f))
    throw new Error(`league.format must be one of ${SCORING_FORMATS.join(", ")} (got "${f}")`);
  if (league.tie_value !== undefined && !(typeof league.tie_value === "number" && league.tie_value >= 0 && league.tie_value <= 1))
    throw new Error("league.tie_value must be a number from 0 to 1 (what a tied category is worth in the standings; Yahoo and ESPN: 0.5)");
  const points = league.scoring !== undefined && league.scoring !== null;
  if (points) return {}; // a points league: the side with more points wins the week, whatever the format says
  if (f === "points") throw new Error('league.format "points" needs league.scoring (each stat and what it is worth)');
  if (f === "h2h_each_category") return { each: { tieValue: league.tie_value ?? DEFAULT_TIE_VALUE } };
  if (f === "h2h_one_win" || f === "roto") return {};
  return { note: FORMAT_ASSUMED_NOTE };
}

export const r2 = (x: number) => Math.round(x * 100) / 100;

/** The each-category result of a simulated matchup, as the output gives it (issue #51). */
export interface EachCategoryOut {
  /** Expected categories won this week, a tie counted as `tie_value` (the league's win-percentage rule). The headline. */
  expected_categories_won: number;
  /** Expected categories won outright, lost and tied (they add up to the number of categories). */
  expected_wins: number; expected_losses: number; expected_ties: number;
  tie_value: number;
  categories_total: number;
  /** The most likely result, wins-losses-ties ("5-4-0"), and its chance in whole percent. */
  most_likely: string; most_likely_pct: number;
  /** The likeliest results, most likely first, in whole percent (at most 8; the rest are rarer). */
  results_pct: { result: string; pct: number }[];
  /** Whole percent of simulated weeks each category ends level. */
  category_ties_pct: Record<string, number>;
}

export function eachOut(e: EachCategoryResult, ties: Record<string, number>, codes: readonly string[]): EachCategoryOut {
  const [top, topP] = e.results[0] ?? ["0-0-0", 0];
  return {
    expected_categories_won: r2(e.score), expected_wins: r2(e.wins), expected_losses: r2(e.losses), expected_ties: r2(e.ties),
    tie_value: e.tieValue, categories_total: codes.length,
    most_likely: top, most_likely_pct: Math.round(topP * 100),
    results_pct: e.results.slice(0, 8).map(([result, p]) => ({ result, pct: Math.round(p * 100) })),
    category_ties_pct: Object.fromEntries(codes.map((c) => [c, Math.round((ties[c] ?? 0) * 100)])),
  };
}

/** Each category's share of the expected category score: win chance + tie value x tie chance (they add up to the score). */
export function categoryScores(wins: Record<string, number>, ties: Record<string, number> | undefined, tieValue: number): Record<string, number> {
  return Object.fromEntries(Object.keys(wins).map((c) => [c, wins[c]! + tieValue * (ties?.[c] ?? 0)]));
}

/**
 * Wording for an each-category league (issue #51): what the move tools call the week win chance becomes expected categories won.
 * Applied to assumptions and explanations only; the numbers are already on the right objective.
 */
export function eachWording(s: string): string {
  return s
    .replace(/a weekly win chance \(more categories won than lost\)/g, "expected categories won")
    .replace(/Each score is a weekly win chance/g, "Each score is expected categories won (a tie counts as the league counts it)")
    .replace(/the average week win chance/g, "the average expected categories won a week")
    .replace(/(your|the other team's|the weekly|the week|weekly|week) win chance/g, (_m, w: string) =>
      w === "your" ? "your expected categories won" : w === "the other team's" ? "the other team's expected categories won" : "expected categories won");
}
