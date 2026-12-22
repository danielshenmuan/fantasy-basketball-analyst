import type { AnalyzeInput } from "./analyze";
import type { DailyOutput, StreamPlan } from "./daily";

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
  /**
   * ANA-273: the drop this matchup's number uses. Chosen this matchup from the horizon's drop and the close alternatives
   * (`LiveWaiver.score`'s `alternatives`), so a drop who still has games this week can give way to one who has none left.
   */
  drop?: string | null;
  /** ANA-273: when to make the move ("Do after tonight's games"), and the dropped player's games that waiting keeps. */
  timing?: {
    text: string; after?: string; by: string; games_kept: number;
    /** ANA-274: the same move made today instead: its result and change against this timing (negative: what moving now costs). */
    if_today?: { week_win_pct: number; delta_points: number; delta_categories?: number };
  };
  /** ANA-274: the dropped player's game days left this matchup (from the first day a move can be made). */
  drop_games_left?: string[];
  /** ANA-273: the same add with each other drop tried, best first (change in expected categories, or week win points). */
  other_drops?: { drop: string | null; delta_categories?: number; delta_points: number }[];
}

/** The live matchup with no move: the waiver's `this_matchup` baseline, the matchup's own daily numbers. */
export interface ThisMatchupBaseline { week_win_pct: number; expected_categories?: number; /** Issue #217: who the user faces this matchup. */ opponent?: string }

export interface LiveWaiver {
  /** Last day of the current matchup period: the rest-of-horizon weeks start after it. */
  periodEnd: string;
  baseline: ThisMatchupBaseline;
  /** The move scored on the live model; when the streaming model finds no such move, why (`ThisMatchupNone`). */
  score(add: { name: string; positions?: string | string[]; injury?: string; return_date?: string }, drop: string | null, alternatives?: string[]): ThisMatchup | ThisMatchupNone;
  /**
   * ANA-273: the streaming plan for this matchup with only `adds` as candidates and only `drops` as drops (the live moves' own),
   * within the adds left: the first move and the follow-ups, each step re-forecast. Absent when the re-run gives none.
   */
  plan?(adds: LiveAdd[], drops: string[], o: { adds_left?: number; open_spot: boolean }): StreamPlan | undefined;
}

type LiveAdd = { name: string; positions?: string | string[]; injury?: string; return_date?: string };

/**
 * Issue #222: why a live waiver move has no `this_matchup`:
 * - "no_game_left": the added player's team has no game in the days an add made now can play this matchup.
 * - "time_limit": the time budget ran out before this move was worked out (it is listed in `partial` too).
 * - "not_scored": the streaming model listed no such move (for example a drop the season check keeps).
 */
export type ThisMatchupNone = "no_game_left" | "time_limit" | "not_scored";

/** Is the waiver this request asks for live: a counted live score, a daily section and a schedule? */
export const liveBaseline = (d: DailyOutput | undefined, opponent?: string): ThisMatchupBaseline | undefined =>
  d ? { week_win_pct: d.baseline_week_win_pct, ...(d.each_category ? { expected_categories: d.each_category.expected_categories_won } : {}), ...(opponent ? { opponent } : {}) } : undefined;

/**
 * The matchup request scoring one waiver move as the only streaming option (no adds limit, no drop rule, no IL move). ANA-273:
 * with `alternatives`, the streaming model picks the best of `drop` and those for this matchup (and its timing).
 */
export function liveMoveInput(input: AnalyzeInput, add: { name: string; positions?: string | string[]; injury?: string; return_date?: string }, drop: string | null, alternatives: string[] = []): AnalyzeInput {
  const m = input.matchup!;
  const droppable = drop === null ? [] : [drop, ...alternatives.filter((x) => x !== drop)];
  const { il_slots: _il, ...league } = input.league;
  return {
    ...input, league, waiver: undefined, trade: undefined,
    matchup: {
      ...m,
      daily: { ...(m.daily ?? {}), stream: { candidates: [add], top: 1, moves_only: true, ...(drop === null ? { droppable: [], open_spot: true } : { droppable }) } },
    },
  };
}

/**
 * ANA-273: the matchup request for the streaming plan over the live moves: `adds` as the only candidates, `drops` as the only
 * drops, the adds left. `plan_only`: the category status (not read from it) is skipped.
 */
export function livePlanInput(input: AnalyzeInput, adds: LiveAdd[], drops: string[], o: { adds_left?: number; open_spot: boolean }): AnalyzeInput {
  const m = input.matchup!;
  const { il_slots: _il, ...league } = input.league;
  return {
    ...input, league, waiver: undefined, trade: undefined,
    matchup: {
      ...m,
      daily: {
        ...(m.daily ?? {}),
        stream: { candidates: adds, top: Math.max(1, adds.length), plan_only: true, droppable: drops, ...(o.open_spot ? { open_spot: true } : {}), ...(o.adds_left !== undefined ? { adds_left: o.adds_left } : {}) },
      },
    },
  };
}

/** The streaming move for `add` (with `drop`, or one of `alternatives`) from a live re-run's daily section. */
export function thisMatchupOf(d: DailyOutput | undefined, add: string, drop: string | null, alternatives: string[] = []): ThisMatchup | undefined {
  const ok = (x: string | null) => x === drop || (x !== null && drop !== null && alternatives.includes(x));
  const mv = d?.streaming?.moves.find((x) => x.add === add && ok(x.drop));
  if (!mv) return undefined;
  const t = mv.timing;
  const others = (d?.streaming?.drop_options ?? []).filter((o) => o.drop !== mv.drop && ok(o.drop))
    .map((o) => ({ drop: o.drop, ...(o.delta_categories !== undefined ? { delta_categories: o.delta_categories } : {}), delta_points: o.delta_points }));
  return {
    drop: mv.drop,
    ...(t ? { timing: { text: t.text, ...(t.after ? { after: t.after } : {}), by: t.by, games_kept: t.games_kept, ...(t.if_today ? { if_today: t.if_today } : {}) } } : {}),
    ...(mv.drop_games_left ? { drop_games_left: mv.drop_games_left } : {}),
    ...(others.length ? { other_drops: others } : {}),
    games: mv.days_played.length, days_played: mv.days_played, counted_days: mv.counted_days, counted_games: mv.counted_days.length, full_days: mv.full_days, week_win_pct: mv.week_win_pct, delta_points: mv.delta_points,
    ...(mv.expected_categories !== undefined ? { expected_categories: mv.expected_categories, delta_categories: mv.delta_categories! } : {}),
    ...(mv.expected_points_delta !== undefined ? { expected_points_delta: mv.expected_points_delta } : {}),
    ...(mv.categories_pct ? { categories_pct: mv.categories_pct } : {}),
  };
}

/** Issue #222: the live re-run's number for `add`/`drop`, or why it has none. */
export function liveMoveScore(d: DailyOutput | undefined, add: string, drop: string | null, alternatives: string[] = []): ThisMatchup | ThisMatchupNone {
  const t = thisMatchupOf(d, add, drop, alternatives);
  if (t) return t;
  return d?.streaming?.schedule_check?.no_games.includes(add) ? "no_game_left" : "not_scored";
}
