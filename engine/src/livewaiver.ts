import type { AnalyzeInput } from "./analyze";
import type { DailyOutput } from "./daily";

/**
 * Issue #68 (Daniel's decision, 2026-12-04): with a live score (`matchup.so_far`) and daily lineups, each waiver move gets two
 * numbers, never blended:
 * - `this_matchup`: the same live model as the streaming plan (live score, real opponent, games from `as_of` only). It is the
 *   streaming number for the same move: the matchup re-run with that add and that drop as the only streaming option.
 * - the move's own numbers: the next `horizon_weeks` weeks against typical opponents, starting after this matchup ends.
 */
export interface ThisMatchup {
  /** The added player's games he plays for you in the days left (none before `as_of`). */
  games: number;
  /** The days he has a game in the days left. */
  days_played: string[];
  /** Issue #219: the days of `days_played` he is placed in a counted slot, and how many. */
  counted_days: string[];
  counted_games: number;
  /** Issue #219: the days of `days_played` your lineup is already full, so he sits. */
  full_days: string[];
  week_win_pct: number;
  /** Points of week win chance against no move, as the streaming plan gives it. */
  delta_points: number;
  /** Each-category leagues: expected categories won this matchup with the move, and the change. */
  expected_categories?: number;
  delta_categories?: number;
  /** Points leagues: change in your expected points this matchup. */
  expected_points_delta?: number;
  /** Issue #218, category leagues: each category's win chance this matchup, whole percent, [no move, with the move]. */
  categories_pct?: Record<string, [number, number]>;
}

/** The live matchup with no move: the waiver's `this_matchup` baseline, the matchup's own daily numbers. */
export interface ThisMatchupBaseline { week_win_pct: number; expected_categories?: number; /** Issue #217: who the user faces this matchup. */ opponent?: string }

export interface LiveWaiver {
  /** Last day of the current matchup period: the rest-of-horizon weeks start after it. */
  periodEnd: string;
  baseline: ThisMatchupBaseline;
  /** The move scored on the live model; undefined when the streaming model finds no such move. */
  score(add: { name: string; positions?: string | string[]; injury?: string; return_date?: string }, drop: string | null): ThisMatchup | undefined;
}

/** Is the waiver this request asks for live: a counted live score, a daily section and a schedule? */
export const liveBaseline = (d: DailyOutput | undefined, opponent?: string): ThisMatchupBaseline | undefined =>
  d ? { week_win_pct: d.baseline_week_win_pct, ...(d.each_category ? { expected_categories: d.each_category.expected_categories_won } : {}), ...(opponent ? { opponent } : {}) } : undefined;

/** The matchup request scoring one waiver move as the only streaming option (no adds limit, no drop rule, no IL move). */
export function liveMoveInput(input: AnalyzeInput, add: { name: string; positions?: string | string[]; injury?: string; return_date?: string }, drop: string | null): AnalyzeInput {
  const m = input.matchup!;
  const { il_slots: _il, ...league } = input.league;
  return {
    ...input, league, waiver: undefined, trade: undefined,
    matchup: {
      ...m,
      daily: { ...(m.daily ?? {}), stream: { candidates: [add], top: 1, ...(drop === null ? { droppable: [], open_spot: true } : { droppable: [drop] }) } },
    },
  };
}

/** The streaming move for `add`/`drop` from a live re-run's daily section. */
export function thisMatchupOf(d: DailyOutput | undefined, add: string, drop: string | null): ThisMatchup | undefined {
  const mv = d?.streaming?.moves.find((x) => x.add === add && x.drop === drop);
  if (!mv) return undefined;
  return {
    games: mv.days_played.length, days_played: mv.days_played, counted_days: mv.counted_days, counted_games: mv.counted_days.length, full_days: mv.full_days, week_win_pct: mv.week_win_pct, delta_points: mv.delta_points,
    ...(mv.expected_categories !== undefined ? { expected_categories: mv.expected_categories, delta_categories: mv.delta_categories! } : {}),
    ...(mv.expected_points_delta !== undefined ? { expected_points_delta: mv.expected_points_delta } : {}),
    ...(mv.categories_pct ? { categories_pct: mv.categories_pct } : {}),
  };
}
