import type { Scenario, PlayerRef } from "./analyze";
import { addDays, gameWeights } from "./availability";
import { fieldDay, parsePositions, slotCount, type Slots } from "./lineup";
import { expectedOver, type CategoryStatus } from "./catstatus";
import { doubtfulSkipNote, questionableRisk, taggedDoubtful, taggedQuestionable } from "./pool";
import { buildPool, parseTargets, resolveAvailability, scaleEntry, DOUBTFUL_SHARE, type CandidateList, type PoolInfo, type UserAvailability } from "./pool";
import type { RoleChange } from "./recent";
import { CATEGORIES } from "./types";
import { parseCategories } from "./anycat";
import type { DailyWeek, Entry } from "./moves";
import type { EachCategoryResult, OpponentDays } from "./matchup";
import { categoryScores, eachOut, r2, type EachCategoryOut } from "./eachcat";
import { resolvePlayer, type Snapshot } from "./snapshot";
import { costsMoreThanItGains, DROP_MARGIN, type DropCost, type DropGuard } from "./dropguard";
import type { SideResult, SideRow } from "./sideutil";

/**
 * Daily lineups and streaming (issue #5). With a daily lineup lock you set your lineup every day, so the days left in the
 * week are modelled one by one: each day the best lineup among the players whose teams play that day. A difference between two
 * simulations, like every other move: start or bench a named player on named days, or add a streamer for the rest of the week.
 */
export interface DailyInput {
  /** First day not yet in the banked stats (YYYY-MM-DD). Default: `as_of`, or the week's first day when the week is not under way. */
  from?: string;
  /** Force a player into the lineup on these days (all remaining days when omitted), if he plays and fits a slot. */
  start?: { name: string; days?: string[] }[];
  /** Sit a player on these days (all remaining days when omitted). */
  bench?: { name: string; days?: string[] }[];
  /**
   * Lineups already set on the league site (My Team page) for days to come: the starters' names per day. Days with no entry use
   * the best lineup among the players who play. Starters whose team has no game that day add nothing.
   */
  set_lineup?: { date: string; starters: string[] }[];
  /** The same for the opponent's roster, when his page shows it. */
  opponent_set_lineup?: { date: string; starters: string[] }[];
  /** Rank free agents by what adding each for the rest of the week does to the weekly win chance. */
  stream?: {
    candidates?: { name: string; positions?: string | string[]; injury?: string; return_date?: string; /** Issue #162: as the host shows them, echoed beside backups: percent rostered and its recent change in points. Never estimated. */ pct_rostered?: number; pct_change?: number }[];
    /**
     * Instead of `candidates` (issue #48): the host's free-agent list read once per sort (each deciding category's stat, last 7
     * or 15 days where the host has them, percent rostered as a fallback), merged by buildPool (pool.ts). Players with games on
     * the days you have an open lineup slot come first.
     */
    candidate_lists?: CandidateList[];
    /** Categories the user named as targets: the pool leans toward them. */
    targets?: string[];
    /** Adds you have left this week. 0: ranked for information, but none can be made. */
    adds_left?: number;
    /** Allow an add with no drop (an open roster spot). */
    open_spot?: boolean;
    /**
     * Issue #222 (internal): a re-run made only for one move's number on this matchup (the live waiver's `this_matchup`). Only
     * `streaming.moves` is read from it, so the multi-day plan, the one-spot-or-two comparison and the drop options are skipped.
     */
    moves_only?: boolean;
    /** ANA-273 (internal): a re-run made only for the live waiver's streaming plan; the caller skips the category status. */
    plan_only?: boolean;
    top?: number;
    /** When an add can play: "same_day" (default) or "next_day". Overrides `league.adds_effective`. */
    adds_effective?: "same_day" | "next_day";
    /**
     * Issue #57: the day each player joined your roster, as the host's transactions show it. Only the plan's day strip uses it:
     * on days before today it shows the dropped player as holding the spot only from the day he joined; without it those days are blank.
     */
    acquired?: { name: string; date: string }[];
    /** Issue #58: players never to drop for a streamer. */
    keep?: string[];
    /** Issue #58: the only players who may be dropped for a streamer (instead of the rest-of-season rule). */
    droppable?: string[];
  };
}

export interface DailyOutput {
  from: string;
  /** Issue #76: the game-time decision lines for the cards (matchup `gtd`). */
  gtd_lines?: string[];
  days: string[];
  /** What to call `baseline_week_win_pct` when quoting it (issue #34): never "daily win chance". */
  label: "week win chance with daily lineups";
  /** Week win chance with daily lineups: the best lineup set each remaining day. */
  baseline_week_win_pct: number;
  /**
   * Beside `baseline_week_win_pct`, from the same simulated weeks (issue #35). Category leagues: the most likely final category
   * score and how often each score happens; a tied category counts as not won. Points leagues: expected points for each side.
   */
  likely_final: {
    categories?: {
      /** "6-3": categories you win, then the rest. */
      most_likely: string;
      categories_won: number;
      categories_total: number;
      /** Whole percent of simulated weeks that end with that score. */
      most_likely_pct: number;
      /** Whole percent of simulated weeks in which you win exactly k categories, k = 0..categories_total. */
      distribution_pct: number[];
    };
    expected_points?: { you: number; opponent: number; margin: number };
  };
  /** Share of the lineup's games left to play; under a third the number is rougher (luck was measured on whole weeks). */
  share_left: number;
  rough: boolean;
  lineup_by_day: { date: string; starters: { name: string; slot?: string }[]; bench_with_game: string[] }[];
  changes?: { label: string; week_win_pct: number; delta_points: number }[];
  streaming?: {
    adds_left?: number;
    /** The day the add is made (the first day a streamer can play): `as_of`, or the first day modelled when that is later. */
    add_date: string;
    /** The week win chance the streaming changes are measured against (`delta_points` is each move's week win chance minus this, unrounded). */
    baseline_week_win_pct: number;
    /** Each-category leagues (issue #51): expected categories won the moves are measured against (they are ranked by `delta_categories`). */
    baseline_expected_categories?: number;
    /**
     * `categories_delta_points` (category leagues): the change in each category's win chance, in points, from the same simulated
     * weeks as `week_win_pct` (issue #46). `expected_points_delta` (points leagues): the change in your expected points.
     */
    moves: ({
      add: string; drop: string | null; days_played: string[]; week_win_pct: number; delta_points: number; addable: boolean; /** Issue #57: when to make the move; the numbers use this timing. */ timing: MoveTiming;
      /** Issue #219: the days in `days_played` the added player is placed in a counted slot. */
      counted_days: string[];
      /** Issue #219: the days in `days_played` your lineup is already full, so he sits (he counts for nothing those days). */
      full_days: string[];
      /** Issue #215: he is listed Questionable (or a game-time decision): the risk, in one line. */
      risk?: string;
      /** Issue #253: his next game in the days an add can play (the first of `days_played`). */
      next_game?: string;
      /** ANA-274: the dropped player's game days left this matchup, from the first day a move can be made (his games at stake). */
      drop_games_left?: string[];
    } & MoveEffect & PickInfo & DropInfo)[];
    /**
     * Issue #253: the schedule check behind the moves. `from`..`to`: the days an add made now can play. `checked`: available players
     * looked at; `with_games`: those with a game in those days (each one simulated); `no_games`: the others, by name.
     */
    schedule_check?: { from: string; to: string; checked: number; with_games: number; no_games: string[] };
    /**
     * Issue #253: set when no move raises the measure. `reason`: no_adds (no add left this week), no_games (no player checked has
     * a game in the days an add can play), no_drop (only a drop the rules keep would help), no_gain (players have games, but none
     * changes the projected result), no_candidates (no available player could be checked). `text`: one line for the user.
     * `adds_note`: with adds left, that they do not carry over to next week. The moves listed are still the best options checked.
     */
    no_move?: { reason: "no_adds" | "no_games" | "no_drop" | "no_gain" | "no_candidates"; text: string; adds_note?: string };
    /** Issue #215: candidates left out because the league page lists them Doubtful (never suggested). */
    doubtful_skipped?: string[];
    /** Issue #58: a streamer would help only by dropping a player who may not be dropped (the rule, `keep` or `droppable`): "No drop is worth it." */
    no_drop?: true;
    /** Issue #58: the best drop would be a player who is out, but the injured list is full: "IL full (4 of 4): move one back or drop a bench player." */
    il_full?: string;
    /** Issue #58: roster players left out as drops for every candidate (rest-of-season value clearly above every streamer's, or `keep`). */
    never_dropped?: string[];
    /** Drops passed over because they cost more over the rest of the season than the move gains this matchup (the season check). */
    season_cost_blocked?: string[];
    /** With `candidate_lists` (issue #48): how the pool was built. For the JSON only. */
    pool?: PoolInfo;
    /**
     * Issue #64: the best streamer (`moves[0].add`) with each drop the rules allow, side by side, best this matchup first: what the
     * move gains this matchup and what that drop costs a week for the rest of the season, so the user can choose the drop. At most
     * DROP_OPTIONS. `season_cost_blocked`: the season check passes this drop over. Data for the card; absent with fewer than two.
     */
    drop_options?: { drop: string | null; il?: string; delta_points: number; delta_categories?: number; expected_points_delta?: number; drop_cost?: DropCost; season_cost_blocked?: true }[];
  };
  /**
   * The multi-day streaming plan (issue #44): the streaming spot used day by day within the adds left. Step one is the best single
   * add (`streaming.moves[0]`); each later step swaps the streamer the plan added for another candidate on a later day, and is kept
   * only when it raises the week win chance. Core players are never dropped after step one. Advice only: the user makes the moves.
   */
  stream_plan?: StreamPlan;
  /**
   * Why this number can differ from the weekly `week_win_pct` (issue #33). Additive and measured; no other number depends on it.
   * The weekly model sums each lineup player's games over the week; the daily model fields the best lineup every day, so a
   * bench player starts on days when a starter has no game. When the opponent is a real roster, `opponent_daily_week_win_pct`
   * gives him the same day-by-day fielding (the headline week win chance with daily lineups does not: it keeps his weekly total).
   */
  compare_with_weekly: {
    weekly_week_win_pct: number;
    /** The headline week win chance with daily lineups: both sides fielded day by day (the opponent too, when a real roster is given). */
    daily_week_win_pct: number;
    /** What the week win chance with daily lineups would be with only your side fielded day by day and the opponent kept at his weekly total (biased toward you; not for quoting). */
    you_only_daily_week_win_pct?: number;
    /** Games in the days modelled: the weekly model's lineup vs the best lineup each day. */
    your_games: { weekly_lineup: number; daily_lineup: number; from_bench: number };
    opponent_games?: { weekly_lineup: number; daily_lineup: number; from_bench: number };
    /**
     * The consistency check (issue #46): this daily simulation with each side held to the weekly model's lineup (no bench starts).
     * It should equal `weekly_week_win_pct`; then the whole gap is the bench games. `consistent` is false when the two are more than
     * CONSISTENCY_POINTS apart, i.e. the gap is larger than the games difference can explain.
     */
    weekly_lineups_week_win_pct: number;
    consistent: boolean;
    /**
     * The gap, step by step, in unrounded points (one decimal): `your_bench` = your bench starts alone (opponent held to the weekly
     * lineup), `opponent_bench` = then his bench starts too. weekly_lineups + your_bench + opponent_bench = daily_week_win_pct.
     */
    gap_points: { weekly_lineups: number; your_bench: number; opponent_bench?: number };
  };
  /**
   * What this number was computed from (issue #46), so that a re-run whose headline moves can say what changed: the day it was
   * run for, the first day modelled, the games each lineup plays in the days modelled (the best lineup each day), where the games
   * left came from (the live score's `games_left`, or the schedule from `from`), and the live score as given.
   */
  inputs: {
    as_of: string;
    from: string;
    games_left: { you: number; opponent?: number; source: "so_far.games_left" | "schedule" };
    live_score?: { you: Record<string, number>; opponent: Record<string, number> };
  };
  /**
   * Only when `set_lineup` or `opponent_set_lineup` was given (issue #37): the week win chance with lineups as set on the site
   * vs the best lineup each day, and the days where a starter slot went to a player with no game while a benched player had one.
   * Measured on the plain roster (no forced starts, benches or streamer); additive, no other number depends on it.
   */
  set_vs_best?: SetVsBest;
  /**
   * Games each lineup plays on every day of the period (the matchup card's day strip): the best lineup each day, or the one set
   * on the site, on the plain roster (no forced starts, benches or streamer), as the headline number uses. `opponent` only with
   * a real opponent roster.
   */
  games_by_day: { date: string; you: number; opponent?: number }[];
  /**
   * The daily lineup card's grid: each of your players on each day left, on the plain roster (no forced starts or benches, no
   * streamer) with the lineup set on the site where one was given, exactly as `baseline_week_win_pct` and `games_by_day` field
   * it. Additive: no number depends on it. A day's counted cells add up to `games_by_day` for that day.
   */
  lineup_grid: LineupGrid;
  /** Category leagues: whole percent of these simulated weeks you win each category (the card's rows, beside the headline). */
  categories_pct?: Record<string, number>;
  /** Each-category leagues (issue #51): the headline. Expected categories won with daily lineups, the most likely result, each category's tie chance. */
  each_category?: EachCategoryOut;
  /** Category leagues: whole percent of the same simulated weeks in which each category ends level (counted as not won). */
  categories_tie_pct?: Record<string, number>;
  notes: string[];
}

export interface StreamPlan {
  adds_effective: "same_day" | "next_day";
  /** Adds left this week, when given. The plan never uses more. */
  adds_left?: number;
  adds_used: number;
  /** The three week win chances with daily lineups: no moves, the single best add kept all week, the full plan. */
  no_moves_week_win_pct: number;
  single_add_week_win_pct: number;
  plan_week_win_pct: number;
  /** Unrounded points, plan minus no moves and plan minus the single best add (one decimal). */
  delta_points: number;
  gain_over_single_points: number;
  /**
   * Each-category leagues (issue #51): the same three as expected categories won, and the plan's gain over no moves and over the
   * single best add. The plan is built on these: each step must raise expected categories won.
   */
  each?: { no_moves: number; single_add: number; plan: number; delta_categories: number; gain_over_single_categories: number };
  /**
   * The moves in order. `date`: the day the user makes the add (with next-day adds he plays from the day after). `drop`: step one
   * drops a rostered player (null: an open spot); later steps drop the streamer the plan added before. `days_played`: the days the
   * added player has a game while he holds the spot. `week_win_pct` and `delta_points`: the week win chance with the plan up to and
   * including this step, and its change from the step before (from no moves for step one).
   */
  steps: ({
    date: string; add: string; drop: string | null; days_played: string[]; week_win_pct: number; delta_points: number; /** Issue #57: when to make this move. `date` is its `by`. */ timing: MoveTiming;
    /** Issue #162: a step made after today. It names a player who may be gone by then; only today's move is firm. */
    provisional?: true;
    /** Issue #162: up to BACKUPS players who play that day, best first, for when the planned one is taken. */
    backups?: Backup[];
    /** Issue #160: a step added for its games within VOLUME_TOLERANCE rather than for a gain (its `delta_points` may be negative). */
    for_games?: true;
    ownership?: { pct_rostered?: number; pct_change?: number };
    /** Issue #215: he is listed Questionable (or a game-time decision): the risk, in one line. */
    risk?: string;
  } & MoveEffect & PickInfo & DropInfo)[];
  /**
   * Every day of the matchup period: who holds the streaming spot (the player step one drops, or null for an open spot, until the
   * first add plays), and how he stands that day. `add`: the name added that day (the day the move is made). Empty with no steps.
   */
  timeline: { date: string; holder: string | null; state: "past" | "counted" | "not_counted" | "no_game"; add?: string }[];
  /** Issue #160: counted games (players placed in a lineup slot) over the days left, with no moves and with the plan. Absent with no steps. */
  games?: GamesAdded;
  /**
   * Issue #160: why adds are left over, in one line, when the plan uses fewer than are left: no free agent plays on a day with an
   * open slot, or another add would cost more than the tolerance (with the measured cost).
   */
  unused_adds?: string;
  /** Issue #161: no moves, one streaming spot (this plan) and two, each with counted games and expected result, within the same adds. */
  spots?: SpotOption[];
  /** Issue #162: set when any step is provisional (made after today). */
  provisional_note?: string;
}

/** Counted games over the days left: per day, and in total (issue #160). */
export interface GamesAdded {
  by_day: { date: string; no_moves: number; plan: number }[];
  no_moves: number;
  plan: number;
  added: number;
}

/** One way to use the adds (issue #161): `spots` roster spots streamed. */
export interface SpotOption {
  spots: 0 | 1 | 2;
  adds_used: number;
  week_win_pct: number;
  /** Each-category leagues: expected categories won. */
  expected_categories?: number;
  /** Counted games over the days left, and the games added against no moves. */
  games: number;
  games_added: number;
  /** The moves, in date order, with the spot each belongs to (none for no moves). */
  moves: { spot: 1 | 2; date: string; add: string; drop: string | null; days_played: string[] }[];
}

/** A player who could take a later step instead of the one planned (issue #162): he plays the day the step is made. */
export type Backup = {
  add: string;
  days_played: string[];
  /** The plan up to and including this step, with him in place of the planned streamer (as the step's own `week_win_pct`). */
  week_win_pct: number;
  /** The step's change with him in place of the planned streamer, as the step's own `delta_points` is measured. */
  delta_points: number;
  /** The change against the planned streamer in points of week win chance (negative: worse than the plan's pick). */
  vs_plan_points: number;
  /** Each-category leagues: the same in expected categories won. */
  vs_plan_categories?: number;
  /** As the host shows them, when the candidate list gave them. */
  ownership?: { pct_rostered?: number; pct_change?: number };
} & MoveEffect;
/** Backups listed under each provisional step (issue #162). */
export const BACKUPS = 3;
/**
 * Issue #160: when adds are left after the plan stops raising the win measure, further steps are made for counted games, each only
 * if the plan's week win chance (expected categories won, each-category leagues) stays within this of the best the plan reached.
 */
export const VOLUME_TOLERANCE = { points: 0.01, categories: 0.05 } as const;

/**
 * When to make a streaming move (issue #57). The added player takes the spot on his first counted game; the player dropped keeps
 * every game before it. So the move loses nothing when it is made after the dropped player's last game before then (`after`) and
 * by `by` (with same-day adds the day of that first game, with next-day adds the day before). The move's numbers use this timing.
 */
export interface MoveTiming {
  /** The latest day to make the move without losing a game. */
  by: string;
  /** The dropped player's last game before the added player's first counted game, from today: make the move after it. */
  after?: string;
  /** True when the best day is today (the added player's first counted game is the first day an add can play). */
  today: boolean;
  /** Games of the dropped player that waiting keeps (lost if the move is made today). */
  games_kept: number;
  /** "Do today", "Do after tonight's games", "Do after Sat Dec 12's games", "Do by Mon Dec 7" (issue #65). */
  text: string;
  /** With games kept (moves only): the same move made today, and its change against the best timing (negative: what moving today costs). */
  if_today?: { week_win_pct: number; delta_points: number; delta_categories?: number };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Mon Dec 7". */
export const dayName = (d: string) => { const t = new Date(d + "T00:00:00Z"); return `${WEEKDAYS[t.getUTCDay()]} ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}`; };

/**
 * The timing of one move (issue #57): `drop` (null: an open spot, or the streamer a later plan step swaps out) gives up the spot
 * on `start`, the first day the added player plays for you. `firstAdd`: the first day a move can be made; `playStart`: the first
 * day an add made then can play. `from`: the dropped player's games that count start here. `swap`: a later plan step that swaps
 * out the plan's own streamer (no games are "kept by waiting").
 */
export function moveTiming(drop: { dates: Map<string, number> } | null, start: string, firstAdd: string, playStart: string, nextDay: boolean, asOf: string, from = playStart, swap = false): MoveTiming {
  const by = nextDay ? addDays(start, -1) : start;
  const kept = drop ? [...drop.dates].filter(([x, w]) => w > 0 && x >= from && x >= playStart && x < start).map(([x]) => x).sort() : [];
  // With next-day adds the move can also be made on the day of his last game (he plays that night, the add plays the next day).
  const lastPlayed = drop ? [...drop.dates].filter(([x, w]) => w > 0 && x >= from && x >= firstAdd && x <= by).map(([x]) => x).sort().pop() : undefined;
  const after = nextDay ? lastPlayed : kept[kept.length - 1];
  const today = by <= firstAdd;
  const when = (x: string) => (x === asOf ? "tonight's games" : `${dayName(x)}'s games`);
  // A later plan step swaps out the plan's own streamer: his games before the swap are his part of the plan, not games kept by waiting.
  const n = swap ? 0 : kept.length;
  // Issue #65: a short instruction. `by`, `after` and `games_kept` carry the rest.
  const text = today ? "Do today" : after ? `Do after ${when(after)}` : `Do by ${dayName(by)}`;
  return { by, ...(after && !today ? { after } : {}), today, games_kept: n, text };
}

/**
 * What a streaming move or plan step does beside the week win chance (issue #46), from the same simulated weeks, against the same
 * reference as its `delta_points`: each category's win chance in points (category leagues), or your expected points (points leagues).
 */
export interface MoveEffect {
  categories_delta_points?: Record<string, number>; expected_points_delta?: number;
  /**
   * Each-category leagues (issue #51): expected categories won with the move (or the plan up to this step), its change against the
   * same reference (the ranking), and each category's part of that change (they add up to it).
   */
  expected_categories?: number; delta_categories?: number; categories_delta?: Record<string, number>;
  /** Issue #218: each category's win chance, whole percent, before (no move) and after: [before, after]. */
  categories_pct?: Record<string, [number, number]>;
}

/**
 * About the player a move adds (issue #47). `role_change`: his minutes moved by a measured amount lately (issue #45).
 * `expected`: with the matchup's category status, his expected totals over the days he plays for you in each category still in
 * play or swing (FG% / FT%: his percentage and attempts), to set beside the gap in `category_status`.
 */
export interface PickInfo { role_change?: RoleChange; expected?: Record<string, number> }

/**
 * Issue #58: about the player a move takes off the active roster. `il`: he is out for the rest of the matchup and moves to an open
 * injured-list slot instead of being dropped (`drop` is null). `drop_cost`: what dropping him costs a week for the rest of the
 * season, the added player kept in his place (rest-of-season form, typical opponents, the weeks after this matchup).
 */
export interface DropInfo { il?: string; drop_cost?: DropCost }

/** Issue #58: the injured list as the league page shows it. `eligible`: ids of active players whose status lets them in. */
export interface IlInfo { slots: number; used: number; eligible: Set<number>; known: boolean }

/** Where one player stands on one day of the lineup grid. */
export interface LineupCell {
  /**
   * counted: plays and is placed in a counted slot. not_counted: has a game but no counted slot is left for him (or the lineup
   * set on the site leaves him out). no_game: his team does not play. out: his team plays but he does not (injured list, an
   * injury window read from the league page, or the user's scenario).
   */
  state: "counted" | "not_counted" | "no_game" | "out";
  /** The slot he fills when counted and the league has named slots. */
  slot?: string;
  /** In the lineup set on the site that day (only when `daily.set_lineup` has that day). */
  in_set_lineup?: true;
}
export interface LineupGrid {
  /** The days left, as `days`. */
  dates: string[];
  /** Your players in roster order, one cell per date. */
  players: { name: string; cells: LineupCell[] }[];
}

export interface SetVsBest {
  /** Both sides as set on the site (days with no set lineup: the best lineup). Equals the week win chance with daily lineups on the plain roster. */
  as_set_week_win_pct: number;
  /** Your side at its best each day, the opponent as set. */
  your_best_week_win_pct: number;
  /** Both sides at their best each day. */
  best_week_win_pct: number;
  /**
   * Each-category leagues (issue #92): expected categories won in the same simulated weeks, as set, your best, both best. The
   * numbers to quote there: the week win chances read 0% or 99% in a lopsided week and hide what a lineup mistake costs.
   */
  as_set_expected_categories?: number;
  your_best_expected_categories?: number;
  best_expected_categories?: number;
  /** Games your lineup plays in the days modelled: as set vs best. */
  you: { games_as_set: number; games_best: number };
  /** The same for the opponent, when his roster was given. */
  opponent?: { games_as_set: number; games_best: number };
  /** Days where the best lineup plays more games than the one set: who sits in a starter slot with no game, and who is benched with one. */
  missed: { side: "you" | "opponent"; date: string; starters_with_no_game: string[]; benched_with_game: string[]; games_lost: number }[];
}

/** A player in a day's pick. `weight` is his output that day: 1, or the ramp share early in a return. */
export interface DayPlayer { entry: Entry; weight: number; positions?: string[]; name: string }

export interface DailyEngine<T> {
  empty(): T;
  plus(a: T, b: T): T;
  /** One day's lineup (already chosen) summed into totals. */
  dayTotals(players: DayPlayer[]): T;
  /** One simulation of the week with `remaining` still to play, `share` of the lineup's week left: win chance and final score. */
  outcome(remaining: T, share: number, weeks: number, opponent?: { remaining: T; share: number }): DailyOutcome;
}
/** What one simulation of the week gives: the win chance (0 to 1) and either the categories-won distribution or expected points. */
export interface DailyOutcome { win: number; distribution?: number[]; expected?: { you: number; opponent: number }; categories?: Record<string, number>; ties?: Record<string, number>; /** Each-category leagues (issue #51). */ each?: EachCategoryResult }
/** What streaming moves and plan steps are ranked by: the week win chance, or expected categories won (each-category leagues, issue #51). */
/** Category win chances summed: the tiebreak when the week win chance is the same (a settled week, ANA-253 follow-up). */
const categoryChance = (o: DailyOutcome): number => (o.categories ? Object.values(o.categories).reduce((t, x) => t + x, 0) : 0);
/** In a win-chance league a settled week leaves every move at the same win chance; a tiny weight on the summed category win
 * chances then ranks the moves by what they do to the categories, so a pickup is still named while adds are left. */
const scoreOf = (o: DailyOutcome): number => o.each?.score ?? (o.win + (o.expected ? 0 : categoryChance(o) * 1e-6));

function likelyFinal(o: DailyOutcome): DailyOutput["likely_final"] {
  const r1 = (x: number) => Math.round(x * 10) / 10;
  if (o.expected) return { expected_points: { you: r1(o.expected.you), opponent: r1(o.expected.opponent), margin: r1(o.expected.you - o.expected.opponent) } };
  if (!o.distribution || o.distribution.length === 0) return {};
  const pct = o.distribution.map((x) => Math.round(x * 100));
  const total = o.distribution.length - 1;
  const k = o.distribution.reduce((best, x, i) => (x > o.distribution![best]! ? i : best), 0);
  return { categories: { most_likely: `${k}-${total - k}`, categories_won: k, categories_total: total, most_likely_pct: pct[k]!, distribution_pct: pct } };
}

interface Row { entry: Entry; positions?: string[]; dates: Map<string, number>; active: boolean }

export function runDaily<T>(
  input: { as_of?: string; league: { lineup_lock?: "daily" | "weekly"; adds_effective?: "same_day" | "next_day"; categories?: string[] }; availability?: UserAvailability },
  snapshot: Snapshot, m: { daily?: DailyInput; scenarios?: Scenario[] },
  a: {
    me: SideResult; weekStart: string;
    /** Last day of the matchup period (issue #43). Default: the Sunday after `weekStart`. */
    weekEnd?: string;
    lineupSlots: Slots; weeks: number; engine: DailyEngine<T>; estimated: Map<number, Entry>;
    gamesFor: (team?: string) => number; asOf: string; hasBanked: boolean; assumptions: string[];
    /** The real opponent's roster, when there is one. */
    opp?: SideResult;
    /** The weekly model's week win chance for the same inputs (0 to 1). */
    weeklyWin: number;
    /**
     * Games each NBA team still plays (`so_far.games_left`), when given: a team's games in the days modelled are its last that many,
     * as in the weekly model. Without it a game on `from` that is already in the live score would be counted twice (issue #46).
     */
    gamesLeft?: (team?: string) => number;
    /** The live score as given (`so_far.you` / `so_far.opponent`), echoed in `inputs`. */
    live?: { you: object; opponent: object };
    /** The matchup's category status (issue #47, standard nine): each pick's expected totals in the categories still live. */
    categoryStatus?: CategoryStatus[];
    /** Issue #58: the rest-of-season drop guard, built on first use. */
    guard?: () => DropGuard;
    /** Issue #58: the injured list. */
    il?: IlInfo;
  },
): DailyOutput {
  const d = m.daily!;
  const notes: string[] = [];
  if (input.league.lineup_lock === "weekly") throw new Error("this league locks lineups weekly (league.lineup_lock): nothing can be changed after the week starts, so there is no daily lineup to model. Ask for next week's lineup instead.");
  if (!snapshot.schedule?.days) throw new Error("matchup.daily needs the day-by-day NBA schedule: pass it as `schedule_days` (skills/matchup/scripts/season-days.mjs prints it) or use a data file that has `schedule.days`.");
  const weekEnd = a.weekEnd ?? addDays(a.weekStart, 6);
  const from = d.from ?? (a.hasBanked ? a.asOf : a.weekStart);
  const days: string[] = [];
  for (let x = from < a.weekStart ? a.weekStart : from; x <= weekEnd; x = addDays(x, 1)) days.push(x);
  if (days.length === 0) throw new Error(`matchup.daily.from (${from}) is after the week ends (${weekEnd})`);

  /**
   * A team's games still to play when the live score's games left are given (issue #46): of its games in the days modelled, the
   * last `games_left`; the earlier ones are already in the live score. Without games left, every game in the days modelled.
   */
  const leftOnly = <G extends { date: string }>(team: string | undefined, games: G[]): G[] => {
    if (!a.gamesLeft) return games;
    const ahead = games.filter((g) => g.date >= days[0]!).map((g) => g.date).sort();
    const gone = new Set(ahead.slice(0, Math.max(0, ahead.length - a.gamesLeft(team))));
    return gone.size === 0 ? games : games.filter((g) => !gone.has(g.date));
  };
  /** `all`: every game of the period, for the whole period's games (the denominator of the share left). */
  const toRow = (r: SideRow, all = false): Row => {
    const w = gameWeights(snapshot, r.entry.team, a.weekStart, a.gamesFor(r.entry.team), r.av, weekEnd);
    return { entry: r.entry, positions: r.positions, dates: new Map((all ? w.games : leftOnly(r.entry.team, w.games)).map((g) => [g.date, g.w])), active: r.active };
  };
  const base = a.me.rows.map((r) => toRow(r));
  const baseAll = a.gamesLeft ? a.me.rows.map((r) => toRow(r, true)) : base;
  const byName = (n: string): number => {
    const h = resolvePlayer(n, snapshot.players);
    if (h.status !== "matched") throw new Error(`daily: "${n}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}`);
    return h.player.id;
  };
  const idsOf = (list?: { name: string; days?: string[] }[]) => new Map((list ?? []).map((x) => [byName(x.name), new Set(x.days ?? days)]));
  const starts = idsOf(d.start), benches = idsOf(d.bench);
  for (const x of [...starts.values(), ...benches.values()]) for (const day of x) if (day < days[0]! || day > weekEnd) throw new Error(`daily: ${day} is outside the days left (${days[0]} to ${weekEnd})`);

  const BIG = 1e6;
  /** One day's lineup: players who play, minus those benched, forced starters first. */
  const setOf = (list: DailyInput["set_lineup"]) => new Map((list ?? []).map((x) => {
    if (x.date < a.weekStart || x.date > weekEnd) throw new Error(`daily: set lineup for ${x.date} is outside the week (${a.weekStart} to ${weekEnd})`);
    return [x.date, new Set(x.starters.map(byName))] as const;
  }));
  const mySet = setOf(d.set_lineup), oppSet = setOf(d.opponent_set_lineup);
  /** Your roster as read: a player not on it is an add (a streamer or a waiver pickup). */
  const rosterIds = new Set(a.me.rows.map((r) => r.entry.id));
  /**
   * One day's lineup. Your side: forced starts first, benches out. A lineup set on the site that day: those players first; of the
   * rest only an add may play, in a slot the set lineup leaves open (issue #219: the user puts a new pickup in an empty slot,
   * which the set lineup, read before the add, cannot show). Rostered players the user left on the bench stay there.
   */
  const pickDay = (rows: Row[], day: string, mine = true) => {
    const set = (mine ? mySet : oppSet).get(day);
    const inSet = (r: Row) => Boolean(set?.has(r.entry.id));
    const avail = rows.filter((r) => r.active && (!set || inSet(r) || (mine && !rosterIds.has(r.entry.id))) && !(mine && benches.get(r.entry.id)?.has(day)))
      .map((r) => ({ r, value: r.entry.value + (mine && starts.get(r.entry.id)?.has(day) ? BIG : 0) + (set && inSet(r) ? BIG : 0), positions: r.positions, games: r.dates.get(day) ?? 0 }));
    return fieldDay(avail, a.lineupSlots, (p) => p.games);
  };
  const dayLineups = (rows: Row[], mine = true) => {
    let tot = a.engine.empty(), games = 0;
    for (const day of days) {
      const picks = pickDay(rows, day, mine);
      tot = a.engine.plus(tot, a.engine.dayTotals(picks.map((p) => ({ entry: p.player.r.entry, weight: p.player.r.dates.get(day)!, positions: p.player.r.positions, name: p.player.r.entry.name }))));
      games += picks.reduce((s, p) => s + p.player.r.dates.get(day)!, 0);
    }
    return { tot, games };
  };
  // A real opponent roster is fielded day by day too, like your side. `null`: keep his weekly total (the old, one-sided number).
  const orows = a.opp ? a.opp.rows.map((r) => toRow(r)) : undefined;
  const orowsAll = a.opp && a.gamesLeft ? a.opp.rows.map((r) => toRow(r, true)) : orows;
  const oppFielded = () => {
    if (!orows) return undefined;
    const od = dayLineups(orows, false);
    let g = 0;
    for (let x = a.weekStart; x <= weekEnd; x = addDays(x, 1)) g += pickDay(orowsAll!, x, false).reduce((u, p) => u + p.player.r.dates.get(x)!, 0);
    return { remaining: od.tot, share: g > 0 ? Math.min(1, od.games / g) : 1 };
  };
  const oppDay = oppFielded();
  const evaluate = (rows: Row[], weeks: number, fullGames: number, opponent: { remaining: T; share: number } | null | undefined = oppDay) => {
    const { tot, games } = dayLineups(rows);
    const share = fullGames > 0 ? Math.min(1, games / fullGames) : 1;
    const outcome = a.engine.outcome(tot, share, weeks, opponent ?? undefined);
    return { win: outcome.win, outcome, share, games };
  };
  // Games the lineup plays over the whole week (the denominator of the share left).
  const fullGamesOf = () => {
    let g = 0;
    for (let x = a.weekStart; x <= weekEnd; x = addDays(x, 1)) g += pickDay(baseAll, x).reduce((s, p) => s + p.player.r.dates.get(x)!, 0);
    return g;
  };
  const fullGames = fullGamesOf();
  const baseEval = evaluate(base, a.weeks, fullGames);
  const lineup_by_day = days.map((date) => {
    const picks = pickDay(base, date);
    const in_ = new Set(picks.map((p) => p.player.r));
    return {
      date,
      starters: picks.map((p) => ({ name: p.player.r.entry.name, ...(p.slot ? { slot: p.slot } : {}) })),
      bench_with_game: base.filter((r) => r.active && (r.dates.get(date) ?? 0) > 0 && !in_.has(r)).map((r) => r.entry.name),
    };
  });
  const out: DailyOutput = {
    from: days[0]!, days, label: "week win chance with daily lineups", baseline_week_win_pct: Math.round(baseEval.win * 100), likely_final: {}, share_left: Math.round(baseEval.share * 100) / 100,
    rough: baseEval.share < 1 / 3, lineup_by_day, notes, compare_with_weekly: undefined as never, games_by_day: [], lineup_grid: undefined as never,
    inputs: undefined as never,
  };
  if (out.rough) notes.push("Late in the week: rougher.");

  if (starts.size > 0 || benches.size > 0) {
    // Compare with the same roster and no forced starts or benches.
    const savedS = new Map(starts), savedB = new Map(benches);
    starts.clear(); benches.clear();
    const plain = evaluate(base, a.weeks, fullGames).win;
    for (const [k, v] of savedS) starts.set(k, v);
    for (const [k, v] of savedB) benches.set(k, v);
    out.changes = [{ label: "your starts and benches", week_win_pct: Math.round(baseEval.win * 100), delta_points: Math.round((baseEval.win - plain) * 1000) / 10 }];
    out.baseline_week_win_pct = Math.round(plain * 100);
    notes.push("baseline_week_win_pct is the best lineup each day with no forced starts or benches; the change shown is what your starts and benches do to it.");
    // With forced changes in place, lineup_by_day shows the lineup with them applied.
  }

  {
    // Explain the gap to the weekly number (issue #33), always on the plain roster: no forced starts or benches, no streamer.
    const savedS = new Map(starts), savedB = new Map(benches);
    starts.clear(); benches.clear();
    const gamesIn = (rs: Row[]) => rs.reduce((t, r) => t + days.reduce((u, x) => u + (r.dates.get(x) ?? 0), 0), 0);
    const round1 = (x: number) => Math.round(x * 10) / 10;
    const games = (chosen: SideRow[], rows: Row[], mine = true) => {
      // Issue #87: a daily-lock side's weekly lineup is itself fielded day by day: its games are those days' lineups.
      const ids = new Set(chosen.map((c) => c.entry.id));
      const weekly = chosen.some((c) => c.counted) ? dayLineups(rows.filter((r) => ids.has(r.entry.id)), mine).games
        : gamesIn(chosen.map((c) => rows.find((r) => r.entry.id === c.entry.id)!).filter((r) => r.active));
      const daily = dayLineups(rows, mine).games;
      return { weekly_lineup: round1(weekly), daily_lineup: round1(daily), from_bench: round1(daily - weekly) };
    };
    const plainEval = evaluate(base, a.weeks, fullGames), plain = plainEval.win;
    // The score beside baseline_week_win_pct comes from this same simulation: the plain roster, as the baseline is.
    out.likely_final = likelyFinal(plainEval.outcome);
    if (plainEval.outcome.each) out.each_category = eachOut(plainEval.outcome.each, plainEval.outcome.ties ?? {}, Object.keys(plainEval.outcome.categories ?? {}));
    if (plainEval.outcome.categories && !plainEval.outcome.expected) {
      out.categories_pct = Object.fromEntries(Object.entries(plainEval.outcome.categories).map(([k, v]) => [k, Math.round(v * 100)]));
      if (plainEval.outcome.ties) out.categories_tie_pct = Object.fromEntries(Object.entries(plainEval.outcome.ties).map(([k, v]) => [k, Math.round(v * 100)]));
    }
    // The consistency check (issue #46): the same simulation with each side held to the weekly model's lineup, the games it plays
    // in the days modelled, and the whole period's games for the share left. Set lineups and forced moves do not apply to it.
    const savedMy = new Map(mySet), savedOpp = new Map(oppSet);
    mySet.clear(); oppSet.clear();
    const held = (chosen: SideRow[], rows: Row[], rowsAll: Row[], mine: boolean) => {
      const ids = new Set(chosen.map((c) => c.entry.id));
      const { tot, games: g } = dayLineups(rows.filter((r) => ids.has(r.entry.id)), mine);
      const own = rowsAll.filter((r) => ids.has(r.entry.id));
      let full = 0;
      for (let x = a.weekStart; x <= weekEnd; x = addDays(x, 1)) full += pickDay(own, x, mine).reduce((u, p) => u + p.player.r.dates.get(x)!, 0);
      return { remaining: tot, share: full > 0 ? Math.min(1, g / full) : 1 };
    };
    const mine = held(a.me.chosen, base, baseAll, true);
    const theirs = a.opp && orows ? held(a.opp.chosen, orows, orowsAll!, false) : undefined;
    const weeklyLineups = a.engine.outcome(mine.remaining, mine.share, a.weeks, theirs).win;
    for (const [k, v] of savedMy) mySet.set(k, v);
    for (const [k, v] of savedOpp) oppSet.set(k, v);
    // Your bench alone: your side day by day as in the headline, the opponent held to the weekly lineup.
    const yourBench = theirs ? evaluate(base, a.weeks, fullGames, theirs).win : plain;
    const r1p = (x: number) => Math.round(x * 1000) / 10;
    const cmp: DailyOutput["compare_with_weekly"] = {
      weekly_week_win_pct: Math.round(a.weeklyWin * 100), daily_week_win_pct: Math.round(plain * 100),
      your_games: games(a.me.chosen, base),
      weekly_lineups_week_win_pct: Math.round(weeklyLineups * 100),
      consistent: Math.abs(weeklyLineups - a.weeklyWin) * 100 <= CONSISTENCY_POINTS,
      gap_points: { weekly_lineups: r1p(weeklyLineups - a.weeklyWin), your_bench: r1p(yourBench - weeklyLineups), ...(theirs ? { opponent_bench: r1p(plain - yourBench) } : {}) },
    };
    if (a.opp && orows) {
      const og = games(a.opp.chosen, orows, false);
      cmp.opponent_games = og;
      cmp.you_only_daily_week_win_pct = Math.round(evaluate(base, a.weeks, fullGames, null).win * 100);
    }
    if (!cmp.consistent) notes.push(`WARNING: with both sides held to the weekly model's lineups the daily simulation gives ${cmp.weekly_lineups_week_win_pct}%, not the weekly ${cmp.weekly_week_win_pct}%: part of the gap is not explained by bench games. Check the games left and the live score (see inputs).`);
    out.inputs = {
      as_of: a.asOf, from: days[0]!,
      games_left: { you: round1(dayLineups(base).games), ...(orows ? { opponent: round1(dayLineups(orows, false).games) } : {}), source: a.gamesLeft ? "so_far.games_left" : "schedule" },
      ...(a.live ? { live_score: { you: liveOf(a.live.you), opponent: liveOf(a.live.opponent) } } : {}),
    };
    const all: string[] = [];
    for (let x = a.weekStart; x <= weekEnd; x = addDays(x, 1)) all.push(x);
    out.games_by_day = all.map((date) => ({ date, you: pickDay(base, date).length, ...(orows ? { opponent: pickDay(orows, date, false).length } : {}) }));
    const picksByDay = days.map((date) => new Map(pickDay(base, date).map((p) => [p.player.r, p.slot] as const)));
    out.lineup_grid = {
      dates: days,
      players: base.map((r) => ({
        name: r.entry.name,
        cells: days.map((date, i): LineupCell => {
          const picked = picksByDay[i]!;
          const w = r.dates.get(date);
          const state: LineupCell["state"] = picked.has(r) ? "counted" : w === undefined ? "no_game" : !r.active || w === 0 ? "out" : "not_counted";
          const slot = picked.get(r);
          return { state, ...(slot ? { slot } : {}), ...(mySet.get(date)?.has(r.entry.id) ? { in_set_lineup: true as const } : {}) };
        }),
      })),
    };
    for (const [k, v] of savedS) starts.set(k, v);
    for (const [k, v] of savedB) benches.set(k, v);
    out.compare_with_weekly = cmp;
    if (a.me.chosen.some((c) => c.counted)) notes.push(`The weekly matchup number and the week win chance with daily lineups both field the best lineup every day (a player with no game that day never holds a counted slot). ${a.opp ? "Both rosters are fielded day by day. " : "No opponent roster was given: the typical opponents are fielded day by day too (positions ignored for them). "}See compare_with_weekly.`);
    else notes.push(`The weekly matchup number counts each lineup player's games all week; the week win chance with daily lineups fields the best lineup every day, so bench players start on days when starters have no game (you: ${cmp.your_games.from_bench >= 0 ? "+" : ""}${cmp.your_games.from_bench} games${cmp.opponent_games ? `, opponent: ${cmp.opponent_games.from_bench >= 0 ? "+" : ""}${cmp.opponent_games.from_bench} games` : ""}). ${a.opp ? "Both rosters are fielded day by day. " : "No opponent roster was given: the typical opponents are fielded day by day too (positions ignored for them). "}See compare_with_weekly.`);
  }

  if (mySet.size > 0 || oppSet.size > 0) {
    // Lineups as set on the site vs the best lineup each day (issue #37). Measured on the plain roster (no forced starts or
    // benches, no streamer), like compare_with_weekly; additive: no other number depends on it. Read-only: it changes no lineup.
    const savedS = new Map(starts), savedB = new Map(benches), savedMy = new Map(mySet), savedOpp = new Map(oppSet);
    starts.clear(); benches.clear();
    const winWith = (keepMine: boolean, keepOpp: boolean) => {
      mySet.clear(); oppSet.clear();
      if (keepMine) for (const [k, v] of savedMy) mySet.set(k, v);
      if (keepOpp) for (const [k, v] of savedOpp) oppSet.set(k, v);
      return evaluate(base, a.weeks, fullGamesOf(), oppFielded()).outcome;
    };
    const asSetO = winWith(true, true), yourBestO = winWith(false, true), bestO = winWith(false, false);
    const asSet = asSetO.win, yourBest = yourBestO.win, best = bestO.win;
    const round1 = (x: number) => Math.round(x * 10) / 10;
    const missed: SetVsBest["missed"] = [];
    const sideGames = (rows: Row[], set: Map<string, Set<number>>, side: "you" | "opponent") => {
      let asSetG = 0, bestG = 0;
      for (const date of days) {
        mySet.clear(); oppSet.clear();
        const bestPicks = pickDay(rows, date, side === "you");
        const bg = bestPicks.reduce((u, p) => u + p.player.r.dates.get(date)!, 0);
        const chosen = set.get(date);
        (side === "you" ? mySet : oppSet).clear();
        if (chosen) (side === "you" ? mySet : oppSet).set(date, chosen);
        const setPicks = pickDay(rows, date, side === "you");
        const sg = setPicks.reduce((u, p) => u + p.player.r.dates.get(date)!, 0);
        asSetG += sg; bestG += bg;
        if (chosen && bg > sg + 1e-9) {
          const plays = (r: Row) => (r.dates.get(date) ?? 0) > 0;
          const inSet = new Set(setPicks.map((p) => p.player.r));
          missed.push({
            side, date,
            starters_with_no_game: rows.filter((r) => chosen.has(r.entry.id) && !plays(r)).map((r) => r.entry.name),
            benched_with_game: bestPicks.map((p) => p.player.r).filter((r) => !inSet.has(r) && !chosen.has(r.entry.id)).map((r) => r.entry.name),
            games_lost: round1(bg - sg),
          });
        }
      }
      return { games_as_set: round1(asSetG), games_best: round1(bestG) };
    };
    const v: SetVsBest = {
      as_set_week_win_pct: Math.round(asSet * 100), your_best_week_win_pct: Math.round(yourBest * 100), best_week_win_pct: Math.round(best * 100),
      ...(asSetO.each && yourBestO.each && bestO.each
        ? { as_set_expected_categories: r2(asSetO.each.score), your_best_expected_categories: r2(yourBestO.each.score), best_expected_categories: r2(bestO.each.score) }
        : {}),
      you: sideGames(base, savedMy, "you"), missed,
    };
    if (orows) v.opponent = sideGames(orows, savedOpp, "opponent");
    mySet.clear(); oppSet.clear();
    for (const [k, v2] of savedMy) mySet.set(k, v2);
    for (const [k, v2] of savedOpp) oppSet.set(k, v2);
    for (const [k, v2] of savedS) starts.set(k, v2);
    for (const [k, v2] of savedB) benches.set(k, v2);
    out.set_vs_best = v;
    if (oppSet.size > 0 && !orows) notes.push("opponent_set_lineup was given without the opponent's roster (matchup.opponent), so it is not used.");
    const headline = v.as_set_expected_categories !== undefined
      ? `Lineups as set on the site: ${v.as_set_expected_categories} expected categories won; with your best lineup each day ${v.your_best_expected_categories}; with both sides at their best each day ${v.best_expected_categories}.`
      : `Lineups as set on the site: ${v.as_set_week_win_pct}% to win the week; with your best lineup each day ${v.your_best_week_win_pct}%; with both sides at their best each day ${v.best_week_win_pct}%.`;
    notes.push(`${headline} ${missed.length > 0 ? `${missed.length} day(s) have a starter slot left to a player with no game while a benched player has one: see set_vs_best.missed.` : "No day has a starter slot left to a player with no game while a benched player has one."} This is a measurement only: the lineup is not changed.`);
  }

  if (d.stream) {
    const s = d.stream;
    const avail = resolveAvailability(input.availability, snapshot.players);
    for (const n of avail.notes) notes.push(n);
    const refOutcome = starts.size === 0 && benches.size === 0 ? baseEval.outcome : evaluate(base, a.weeks, fullGames).outcome;
    const ref = refOutcome.win, refScore = scoreOf(refOutcome);
    // A pickup is made now: it cannot play on days before as_of (nor before the days modelled).
    const firstAdd = a.asOf > days[0]! ? a.asOf : days[0]!;
    const effective = s.adds_effective ?? input.league.adds_effective ?? "same_day";
    if (effective !== "same_day" && effective !== "next_day") throw new Error('adds_effective must be "same_day" or "next_day"');
    const nextDay = effective === "next_day";
    // The first day an add can play. Next-day adds: the day after the move, and the player dropped keeps the days before.
    const playStart = nextDay ? addDays(firstAdd, 1) : firstAdd;
    const keepUntil = (r: Row, start: string): Row => ({ ...r, dates: new Map([...r.dates].filter(([x]) => x < start)) });
    // The candidates: as sent, or built from the host's sorted lists (issue #48), preferring games on days with an open slot.
    let candidates = s.candidates;
    let poolInfo: PoolInfo | undefined;
    if (s.candidate_lists) {
      const open = new Set(days.filter((x) => x >= playStart && pickDay(base, x).length < slotCount(a.lineupSlots)));
      const gamesOf = (c: { name: string }) => {
        const h = resolvePlayer(c.name, snapshot.players);
        const e = h.status === "matched" ? a.estimated.get(h.player.id) : undefined;
        if (!e) return undefined;
        const g = leftOnly(e.team, gameWeights(snapshot, e.team, a.weekStart, a.gamesFor(e.team), undefined, weekEnd).games).filter((x) => x.date >= playStart);
        return g.length === 0 ? 0 : g.filter((x) => open.has(x.date)).length + g.length / 100;
      };
      const built = buildPool(s.candidate_lists, { targets: parseTargets(s.targets, input.league.categories ? parseCategories(input.league.categories) : [...CATEGORIES]) ?? [], exclude: avail.excludeKeys, games: gamesOf });
      candidates = built.candidates;
      poolInfo = built.info;
    }
    if (!Array.isArray(candidates) || candidates.length === 0) throw new Error("daily.stream.candidates (or candidate_lists) must list at least one available player");
    const withAdd = (drop: Row | null, add: Row, on: Row[] = base) => (nextDay
      ? on.map((r) => (r === drop ? keepUntil(r, playStart) : r))
      : on.filter((r) => r !== drop)).concat(add);
    /**
     * Issue #57: the move made on its best day. The added player takes the spot on his first counted game (`start`), and the
     * player dropped keeps every game before it: any move day after the dropped player's last game before then, and by that
     * day, loses nothing. A move made today instead also throws those games away.
     */
    const timed = (drop: Row | null, add: Row, on: Row[] = base) => {
      const now = withAdd(drop, add, on);
      const games = [...add.dates.keys()].sort();
      const start = games.find((x) => pickDay(now, x).some((p) => p.player.r === add)) ?? games[0]!;
      const t = moveTiming(drop, start, firstAdd, playStart, nextDay, a.asOf);
      if (start === playStart) return { rows: now, add, timing: t };
      const late: Row = { ...add, dates: new Map([...add.dates].filter(([x]) => x >= start)) };
      return { rows: on.map((r) => (r === drop ? keepUntil(r, start) : r)).concat(late), add: late, timing: t, now };
    };
    const quick = Math.min(a.weeks, 2500);
    // Issue #58: who may be dropped. `keep` never; `droppable`, when given, only those; otherwise a player whose rest-of-season
    // value is at most the streamer's plus DROP_MARGIN. A player out for the rest of the matchup moves to an open IL slot instead.
    const keepIds = new Set((s.keep ?? []).map(byName));
    const onlyIds = s.droppable ? new Set(s.droppable.map(byName)) : undefined;
    let g: DropGuard | undefined;
    const guard = () => (g ??= a.guard?.());
    const outRest = (r: Row) => ![...r.dates].some(([x, w]) => w > 0 && x >= playStart);
    const ilRoom = a.il ? a.il.slots - a.il.used : 0;
    const ilOut = (r: Row) => Boolean(a.il?.eligible.has(r.entry.id)) && outRest(r);
    const allowed = (d: Row, c: Entry) => {
      if (keepIds.has(d.entry.id)) return false;
      if (onlyIds) return onlyIds.has(d.entry.id);
      const vd = guard()?.value(d.entry.id), vc = guard()?.value(c.id);
      return vd === undefined || vc === undefined || vd <= vc + DROP_MARGIN;
    };
    type Drop = { row: Row | null; il?: Row };
    const drops: Drop[] = [
      // IL moves first: of two equal scores (a player out drops nothing either way), the IL move is kept.
      ...(ilRoom > 0 ? base.filter((r) => r.active && ilOut(r)).map((r) => ({ row: null, il: r })) : []),
      ...base.filter((r) => r.active).map((r) => ({ row: r })), ...(s.open_spot ? [{ row: null }] : []),
    ];
    const everAllowed = new Set<number>();
    const seasonBlocked = new Set<string>();
    let bestAny: { drop: Row | null; score: number } | null = null;
    type Option = { c: Row; drop: Row | null; il?: Row; score: number; m: ReturnType<typeof timed> };
    /** Every allowed (streamer, drop) option, then the best per streamer that passes the season check. */
    const options: Option[] = [];
    const found: Option[] = [];
    /** Every candidate found, for the plan's later steps: his team's game days in the period. */
    const pool: { entry: Entry; positions?: string[]; games: string[]; ownership?: { pct_rostered?: number; pct_change?: number }; /** Issue #215. */ risk?: string }[] = [];
    let simulated = 0;
    /** Issue #253: available players whose team has no game in the days an add can play. */
    const noGameNames: string[] = [...(poolInfo?.no_games ?? [])];
    // Issue #215: a Doubtful player is never suggested; a Questionable one only with the risk stated.
    const doubtfulSkipped = new Set(poolInfo?.doubtful ?? []);
    const riskOf = new Map<number, string>();
    for (const c of candidates) {
      if (taggedDoubtful(c.injury)) { doubtfulSkipped.add(c.name); continue; }
      const h = resolvePlayer(c.name, snapshot.players);
      if (h.status !== "matched") { notes.push(`WARNING: streaming candidate "${c.name}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}; skipped.`); continue; }
      if (c.injury && taggedQuestionable(c.injury)) riskOf.set(h.player.id, questionableRisk(h.player.name, c.injury));
      if (avail.exclude.has(h.player.id)) continue;
      const e0 = a.estimated.get(h.player.id);
      if (!e0 || base.some((r) => r.entry.id === e0.id)) continue;
      const e = avail.doubtful.has(e0.id) ? scaleEntry(e0, DOUBTFUL_SHARE) : e0;
      const w = leftOnly(e.team, gameWeights(snapshot, e.team, a.weekStart, a.gamesFor(e.team), undefined, weekEnd).games);
      const row: Row = { entry: e, positions: parsePositions(c.positions), dates: new Map(w.filter((g) => g.date >= playStart).map((g) => [g.date, 1])), active: true };
      const own = typeof (c as { pct_rostered?: unknown }).pct_rostered === "number" || typeof (c as { pct_change?: unknown }).pct_change === "number"
        ? { ...(typeof (c as { pct_rostered?: unknown }).pct_rostered === "number" ? { pct_rostered: (c as { pct_rostered: number }).pct_rostered } : {}), ...(typeof (c as { pct_change?: unknown }).pct_change === "number" ? { pct_change: (c as { pct_change: number }).pct_change } : {}) }
        : undefined;
      pool.push({ entry: e, positions: row.positions, games: w.map((g) => g.date), ...(own ? { ownership: own } : {}), ...(riskOf.has(e.id) ? { risk: riskOf.get(e.id)! } : {}) });
      if (row.dates.size === 0) { noGameNames.push(e.name); continue; }
      simulated++;
      for (const d of drops) {
        const ok = d.row === null || allowed(d.row, e);
        if (d.row && ok) everAllowed.add(d.row.entry.id);
        // A drop the rule leaves out is still scored once: the IL-full note needs the best drop whatever the rule says.
        const m = timed(d.row, row);
        const score = scoreOf(evaluate(m.rows, quick, fullGames).outcome);
        if (!bestAny || score > bestAny.score) bestAny = { drop: d.row, score };
        if (!ok) continue;
        options.push({ c: m.add, drop: d.row, ...(d.il ? { il: d.il } : {}), score, m });
      }
    }
    // The season check (dropguard.ts): best option first; a drop that costs more over the rest of the season than the move gains
    // this matchup is passed over for that streamer's next best. Checked lazily, so only the options that could be shown are costed.
    {
      const unit = refOutcome.each ? 1 : 100;
      const chosen = new Set<number>();
      const want = s.top ?? 5;
      for (const o of [...options].sort((x, y) => y.score - x.score)) {
        if (found.length >= want) break;
        if (chosen.has(o.c.entry.id)) continue;
        if (o.drop && !onlyIds && costsMoreThanItGains(guard()?.cost(o.drop.entry.id, o.c.entry.id), (o.score - refScore) * unit, guard()?.weeks_left ?? 0)) {
          seasonBlocked.add(o.drop.entry.name);
          continue;
        }
        chosen.add(o.c.entry.id);
        found.push(o);
      }
    }
    const top = found.slice(0, s.top ?? 5).map((f) => {
      const rows = f.m.rows;
      const o = evaluate(rows, a.weeks, fullGames).outcome;
      const t = f.m.timing;
      // Made today instead: the dropped player's games before the add's first counted game are lost too.
      // ANA-274: worked out on the live waiver's re-run too, so the cost of moving today is always stated.
      const today = f.m.now && t.games_kept > 0 ? evaluate(f.m.now, a.weeks, fullGames).outcome : undefined;
      const timing: MoveTiming = today
        // ANA-274: moving today keeps the same add's games and loses the drop's, so it can never gain: a positive change is
        // simulation noise and reads as 0.
        ? { ...t, if_today: { week_win_pct: Math.round(Math.min(today.win, o.win) * 100), delta_points: Math.min(0, Math.round((today.win - o.win) * 1000) / 10), ...(today.each && o.each ? { delta_categories: Math.min(0, r2(today.each.score - o.each.score)) } : {}) } }
        : t;
      const cost = f.drop ? guard()?.cost(f.drop.entry.id, f.c.entry.id) : undefined;
      const info: DropInfo = { ...(f.il ? { il: f.il.entry.name } : {}), ...(cost ? { drop_cost: cost } : {}) };
      const days_played = [...f.c.dates.keys()].sort();
      const counted_days = days_played.filter((x) => pickDay(rows, x).some((q) => q.player.r === f.c));
      return { add: f.c.entry.name, drop: f.drop ? f.drop.entry.name : null, days_played, counted_days, full_days: days_played.filter((x) => !counted_days.includes(x)), win: o.win, score: scoreOf(o), outcome: o, f, rows, timing, info };
    }).sort((x, y) => y.score - x.score);
    // Issue #64: the best streamer with every drop the rules allow, side by side (the drop is the user's choice).
    const dropOptions = (() => {
      const t = top[0];
      if (!t) return undefined;
      const unit = refOutcome.each ? 1 : 100;
      const list = options.filter((o) => o.c.entry.id === t.f.c.entry.id).sort((x, y) => y.score - x.score).slice(0, DROP_OPTIONS);
      if (list.length < 2) return undefined;
      return list.map((o) => {
        const oc = o === t.f ? t.outcome : evaluate(o.m.rows, a.weeks, fullGames).outcome;
        const cost = o.drop ? guard()?.cost(o.drop.entry.id, o.c.entry.id) : undefined;
        const blocked = Boolean(o.drop && !onlyIds && costsMoreThanItGains(cost, (scoreOf(oc) - refScore) * unit, guard()?.weeks_left ?? 0));
        const eff = effectOf(oc, refOutcome);
        return {
          drop: o.drop ? o.drop.entry.name : null, ...(o.il ? { il: o.il.entry.name } : {}), delta_points: Math.round((oc.win - ref) * 1000) / 10,
          ...(oc.each && refOutcome.each ? { delta_categories: r2(oc.each.score - refOutcome.each.score) } : {}),
          ...(eff.expected_points_delta !== undefined ? { expected_points_delta: eff.expected_points_delta } : {}),
          ...(cost ? { drop_cost: cost } : {}), ...(blocked ? { season_cost_blocked: true as const } : {}),
        };
      });
    })();
    const live = a.categoryStatus?.filter((x) => x.status !== "decided").map((x) => x.category);
    const pickInfo = (e: Entry, daysPlayed: string[]): PickInfo => ({
      ...(e.basis?.role_change ? { role_change: e.basis.role_change } : {}),
      ...(live?.length ? { expected: expectedOver(e.averages, daysPlayed.length, live) } : {}),
    });
    out.streaming = {
      ...(s.adds_left !== undefined ? { adds_left: s.adds_left } : {}),
      add_date: firstAdd, baseline_week_win_pct: Math.round(ref * 100), ...(refOutcome.each ? { baseline_expected_categories: r2(refScore) } : {}),
      moves: top.map((f) => ({
        add: f.add, drop: f.drop, days_played: f.days_played, counted_days: f.counted_days, full_days: f.full_days, week_win_pct: Math.round(f.win * 100),
        delta_points: Math.round((f.win - ref) * 1000) / 10, addable: s.adds_left === undefined || s.adds_left > 0, ...effectOf(f.outcome, refOutcome),
        ...pickInfo(f.f.c.entry, f.days_played), timing: f.timing, ...f.info,
        ...(riskOf.has(f.f.c.entry.id) ? { risk: riskOf.get(f.f.c.entry.id)! } : {}),
        ...(f.days_played.length ? { next_game: f.days_played[0]! } : {}),
        ...(f.f.drop ? { drop_games_left: [...f.f.drop.dates].filter(([x, w]) => w > 0 && x >= firstAdd && x <= weekEnd).map(([x]) => x).sort() } : {}),
      })),
      schedule_check: { from: playStart, to: weekEnd, checked: simulated + noGameNames.length, with_games: simulated, no_games: noGameNames },
      ...(doubtfulSkipped.size ? { doubtful_skipped: [...doubtfulSkipped] } : {}),
      ...(poolInfo ? { pool: { ...poolInfo, simulated } } : {}),
      ...(dropOptions ? { drop_options: dropOptions } : {}),
    };
    if (doubtfulSkipped.size) notes.push(doubtfulSkipNote([...doubtfulSkipped]));
    {
      // Issue #58: nothing may be dropped, the IL is full, and the players never dropped.
      // "No drop is worth it": a streamer would help, but only by dropping a player the rule keeps.
      const worst = bestAny as { drop: Row | null; score: number } | null;
      if (found.length === 0 && simulated > 0 && !s.open_spot && worst && worst.score > refScore) out.streaming.no_drop = true;
      if (a.il?.known && ilRoom <= 0 && worst?.drop && ilOut(worst.drop) && worst.score > refScore) out.streaming.il_full = `IL full (${a.il.used} of ${a.il.slots}): move one back or drop a bench player.`;
      const never = base.filter((r) => r.active && !everAllowed.has(r.entry.id)).map((r) => r.entry.name);
      if (simulated > 0 && never.length) out.streaming.never_dropped = never;
      if (seasonBlocked.size) out.streaming.season_cost_blocked = [...seasonBlocked];
    }
    {
      // Issue #253: when nothing helps, say why: the add limit, the schedule, the drop rules, or the projection.
      const helps = top.some((f) => f.score > refScore);
      if (!helps || s.adds_left === 0) {
        const n = simulated + noGameNames.length;
        const span = playStart === weekEnd ? `on ${dayName(playStart)}` : `from ${dayName(playStart)} to ${dayName(weekEnd)}`;
        const measure = refOutcome.each ? "expected categories won" : "week win chance";
        const players = (k: number) => `${k} available player${k === 1 ? "" : "s"}`;
        const full = top.length > 0 && top.every((f) => f.counted_days.length === 0);
        const nm: NonNullable<NonNullable<DailyOutput["streaming"]>["no_move"]> =
          s.adds_left === 0 ? { reason: "no_adds", text: "You have no adds left this week, so no pickup can be made this matchup." }
          : out.streaming.no_drop ? { reason: "no_drop", text: "No drop is worth it." }
          : n === 0 ? { reason: "no_candidates", text: "No available player could be checked: every candidate given is on a roster, ruled out or not found." }
          : simulated === 0 ? { reason: "no_games", text: `None of the ${players(n)} checked ${n === 1 ? "has" : "have"} a game ${span}, the days an add made ${firstAdd === a.asOf ? "today" : `on ${dayName(firstAdd)}`} can play.` }
          : { reason: "no_gain", text: `${simulated === n ? (n === 1 ? "The 1 available player checked has" : `All ${players(n)} checked have`) : `${simulated} of the ${players(n)} checked ${simulated === 1 ? "has" : "have"}`} a game ${span}, but none raises your ${measure}${full ? ": your lineup is already full on the days they play" : ""}. The closest options are listed.` };
        if (s.adds_left !== undefined && s.adds_left > 0) nm.adds_note = "Adds left this week do not carry over to next week.";
        out.streaming.no_move = nm;
      }
    }
    // Issue #222: a live waiver re-run reads only streaming.moves; the plan and the one-spot-or-two comparison are skipped.
    if (s.moves_only) return out;
    const acquired = new Map<string, string>();
    for (const x of s.acquired ?? []) {
      if (typeof x?.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) throw new Error("daily.stream.acquired needs {name, date} with date as YYYY-MM-DD");
      const r = base.find((b) => b.entry.id === byName(x.name));
      if (r) acquired.set(r.entry.name, x.date);
    }
    type PlanArgs = Parameters<typeof streamPlan>[0];
    const planArgs: PlanArgs = {
      ref, refScore, refOutcome, top: top[0], addsLeft: s.adds_left, effective, firstAdd, playStart, weekStart: a.weekStart, weekEnd, days, pool, quick, weeks: a.weeks, asOf: a.asOf,
      ...(acquired.size ? { acquired } : {}), base,
      dropInfo: (add) => {
        const t = top[0]!;
        if (add === t.f.c) return t.info;
        const cost = t.f.drop ? guard()?.cost(t.f.drop.entry.id, add.entry.id) : undefined;
        return { ...(t.info.il ? { il: t.info.il } : {}), ...(cost ? { drop_cost: cost } : {}) };
      },
      laterCost: (dropped, add) => guard()?.costAfter(dropped.entry.id, add.entry.id, top[0]!.f.drop?.entry.id ?? null),
      seasonCheck: onlyIds ? undefined : { weeksLeft: guard()?.weeks_left ?? 0, unit: refOutcome.each ? 1 : 100 },
      evaluate: (rows, n) => evaluate(rows, n, fullGames).outcome, pickDay: (rows, date) => pickDay(rows, date).map((p) => p.player.r),
    };
    let mainCap: { rows: Row[]; outcome: DailyOutcome } | undefined;
    out.stream_plan = streamPlan({ ...planArgs, capture: (c) => { mainCap = c; } });
    const mainPlan = out.stream_plan;
    // Issue #161: one streaming spot against two, within the same adds left.
    if (mainCap && mainPlan.steps.length > 0 && (s.adds_left === undefined || s.adds_left >= 2)) {
      const gamesIn = (rows: Row[]) => days.reduce((t, x) => t + pickDay(rows, x).length, 0);
      const noGames = gamesIn(base);
      const mv = (spot: 1 | 2, steps: StreamPlan["steps"]) => steps.map((x) => ({ spot, date: x.date, add: x.add, drop: x.drop, days_played: x.days_played }));
      const opt = (spots: 0 | 1 | 2, used: number, win: number, o: DailyOutcome | undefined, rows: Row[], moves: SpotOption["moves"]): SpotOption => {
        const g = gamesIn(rows);
        return { spots, adds_used: used, week_win_pct: Math.round(win * 100), ...(o?.each ? { expected_categories: r2(o.each.score) } : {}), games: g, games_added: Math.round((g - noGames) * 10) / 10, moves };
      };
      const options: SpotOption[] = [
        opt(0, 0, ref, refOutcome, base, []),
        opt(1, mainPlan.steps.length, mainCap.outcome.win, mainCap.outcome, mainCap.rows, mv(1, mainPlan.steps)),
      ];
      // Spot one may use half the adds (rounded up), spot two the rest: the plan above, when it already fits in that half.
      const half = s.adds_left === undefined ? undefined : Math.ceil(s.adds_left / 2);
      let first: { rows: Row[]; outcome: DailyOutcome; plan: StreamPlan } | undefined;
      if (half === undefined || (mainPlan.steps.length <= half && !mainPlan.steps.some((x) => x.for_games))) first = { ...mainCap, plan: mainPlan };
      else {
        let cap: { rows: Row[]; outcome: DailyOutcome } | undefined;
        const pl = streamPlan({ ...planArgs, maxSteps: half, extras: false, capture: (c) => { cap = c; } });
        if (cap && pl.steps.length > 0) first = { ...cap, plan: pl };
      }
      if (first) {
        const idOf = (n: string) => pool.find((q) => q.entry.name === n)?.entry.id;
        const used1 = new Set(first.plan.steps.map((x) => idOf(x.add)!));
        const baseIds = new Set(base.map((r) => r.entry.id));
        const firstDrop = first.plan.steps[0]!.drop;
        const ref2 = first.outcome, ref2Score = scoreOf(ref2), unit = refOutcome.each ? 1 : 100;
        const rest = pool.filter((q) => !used1.has(q.entry.id));
        const cand2: { c: Row; drop: Row; score: number; m: ReturnType<typeof timed> }[] = [];
        for (const q of rest) {
          const row: Row = { entry: q.entry, positions: q.positions, dates: new Map(q.games.filter((x) => x >= playStart).map((x) => [x, 1] as [string, number])), active: true };
          if (row.dates.size === 0) continue;
          for (const d of first.rows) {
            if (!baseIds.has(d.entry.id) || d.entry.name === firstDrop || !d.active || !allowed(d, q.entry)) continue;
            const m = timed(d, row, first.rows);
            cand2.push({ c: m.add, drop: d, score: scoreOf(evaluate(m.rows, quick, fullGames).outcome), m });
          }
        }
        let top2: NonNullable<PlanArgs["top"]> | undefined;
        for (const o of cand2.sort((x, y) => y.score - x.score)) {
          if (!(o.score > ref2Score)) break;
          if (!onlyIds && costsMoreThanItGains(guard()?.cost(o.drop.entry.id, o.c.entry.id), (o.score - ref2Score) * unit, guard()?.weeks_left ?? 0)) continue;
          const oc = evaluate(o.m.rows, a.weeks, fullGames).outcome;
          top2 = { add: o.c.entry.name, drop: o.drop.entry.name, days_played: [...o.c.dates.keys()].sort(), win: oc.win, score: scoreOf(oc), outcome: oc, f: { c: o.c, drop: o.drop }, rows: o.m.rows, timing: o.m.timing };
          break;
        }
        let two: SpotOption;
        if (top2) {
          let cap2: { rows: Row[]; outcome: DailyOutcome } | undefined;
          const t2 = top2;
          const plan2 = streamPlan({
            ...planArgs, ref: ref2.win, refScore: ref2Score, refOutcome: ref2, top: t2, base: first.rows, pool: rest, extras: false, maxSteps: undefined,
            addsLeft: s.adds_left === undefined ? undefined : s.adds_left - first.plan.steps.length,
            dropInfo: () => ({}), laterCost: (dropped, add) => guard()?.costAfter(dropped.entry.id, add.entry.id, t2.f.drop?.entry.id ?? null),
            capture: (c) => { cap2 = c; },
          });
          if (cap2 && plan2.steps.length > 0) two = opt(2, first.plan.steps.length + plan2.steps.length, cap2.outcome.win, cap2.outcome, cap2.rows, [...mv(1, first.plan.steps), ...mv(2, plan2.steps)].sort((x, y) => x.date.localeCompare(y.date)));
          else two = opt(2, first.plan.steps.length, first.outcome.win, first.outcome, first.rows, mv(1, first.plan.steps));
        } else two = opt(2, first.plan.steps.length, first.outcome.win, first.outcome, first.rows, mv(1, first.plan.steps));
        options.push(two);
      }
      mainPlan.spots = options;
    }
    // Each step's added player (issue #47): role change and expected totals over the days he plays for you.
    const entryOf = new Map(pool.map((x) => [x.entry.name, x.entry]));
    for (const st of out.stream_plan.steps) { const e = entryOf.get(st.add); if (e) Object.assign(st, pickInfo(e, st.days_played)); }
    notes.push(`A streamer is added ${top[0] && !top[0].timing.today ? "on the day shown" : "now"} and kept for the rest of the week; dropping him again, and the add that takes, are not modelled. Positions are checked only when the league has slots and you gave them.`);
    if (s.adds_left === 0) notes.push("No adds left.");
  }
  return out;
}

/**
 * Issue #46: with both sides held to the weekly model's lineups the daily simulation must give the weekly number; more than this
 * many points apart means the daily-vs-weekly gap is not explained by the bench games (`compare_with_weekly.consistent`).
 */
export const CONSISTENCY_POINTS = 3;
/** Issue #64: drops shown side by side for the best streamer. */
export const DROP_OPTIONS = 6;

/** A move's effect beside its week win chance (issue #46): `o` minus `ref`, from the same simulated weeks. */
function effectOf(o: DailyOutcome, ref: DailyOutcome): MoveEffect {
  if (o.expected && ref.expected) return { expected_points_delta: Math.round((o.expected.you - ref.expected.you) * 10) / 10 };
  if (!o.categories || !ref.categories) return {};
  const points = {
    categories_delta_points: Object.fromEntries(Object.keys(o.categories).map((k) => [k, Math.round((o.categories![k]! - (ref.categories![k] ?? 0)) * 1000) / 10])),
    categories_pct: Object.fromEntries(Object.keys(o.categories).map((k) => [k, [Math.round((ref.categories![k] ?? 0) * 100), Math.round(o.categories![k]! * 100)] as [number, number]])),
  };
  if (!o.each || !ref.each) return points;
  const a = categoryScores(o.categories, o.ties, o.each.tieValue), b = categoryScores(ref.categories, ref.ties, ref.each.tieValue);
  return {
    ...points, expected_categories: r2(o.each.score), delta_categories: r2(o.each.score - ref.each.score),
    categories_delta: Object.fromEntries(Object.keys(a).map((k) => [k, r2(a[k]! - (b[k] ?? 0))])),
  };
}

/** The numbers of a live score as given, for the `inputs` echo. */
const liveOf = (x: object): Record<string, number> => Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === "number"));

/** Partial plans kept at each step (issue #44): 1 is the step-by-step plan the owner approved (option A). */
export const PLAN_BEAM = 1;

/** One holder of the streaming spot in a plan: the player added, his game days in the period, and the day he takes the spot. */
interface Span { c: Row; start: string }
interface PlanState { spans: Span[]; used: Set<number>; score: number; win: number }

/** A plan step's timing: as the move's, without the "made today" comparison (the plan is scored at its best timing). */
const stepTiming = (t: MoveTiming): MoveTiming => { const { if_today: _, ...rest } = t; return rest; };

/**
 * The multi-day streaming plan (issue #44), step by step: step one is the best single add (issue #57: made on its best day, the
 * player dropped keeping his games until then); then, while adds are left, the best other streamer to hold the spot for a while:
 * after the plan's last streamer (swapping him out), or before its first add (in the days the dropped player has no game left
 * worth keeping). Every option is scored on the same fixed-seed simulated weeks, the quick size first, the chosen one at full
 * size. A step that does not raise the week win chance (expected categories in each-category leagues) ends the plan.
 * Each streamer takes the spot on one of his game days, so every move is made on the latest day that loses nothing.
 */
function streamPlan(p: {
  ref: number; refScore: number; refOutcome: DailyOutcome;
  top?: { add: string; drop: string | null; days_played: string[]; win: number; score: number; outcome: DailyOutcome; f: { c: Row; drop: Row | null }; rows: Row[]; timing: MoveTiming };
  asOf: string;
  /** Issue #57: the days each of your players joined the roster (the host's transaction date), when given. */
  acquired?: Map<string, string>;
  base: Row[];
  /** Issue #58: the first step's IL move or drop cost, for the player it adds. */
  dropInfo: (add: Row) => DropInfo;
  /** Issue #85: what dropping a streamer the plan added earlier costs a week for the rest of the season, for the one added after him. */
  laterCost?: (dropped: Row, add: Row) => DropCost | undefined;
  /** Issue #85: the season check on a step that drops an earlier add (off with `stream.droppable`); `unit` puts a gain on the cost's. */
  seasonCheck?: { weeksLeft: number; unit: number };
  addsLeft?: number; effective: "same_day" | "next_day"; firstAdd: string; playStart: string; weekStart: string; weekEnd: string; days: string[];
  pool: { entry: Entry; positions?: string[]; games: string[]; ownership?: { pct_rostered?: number; pct_change?: number }; risk?: string }[]; quick: number; weeks: number;
  evaluate: (rows: Row[], weeks: number) => DailyOutcome; pickDay: (rows: Row[], date: string) => Row[];
  /** Fewer steps than the adds left (issue #161: the share of the adds one spot may use). */
  maxSteps?: number;
  /** Issue #160/#162: games added, volume steps and backups. Off for the second spot. */
  extras?: boolean;
  /** Receives the final roster rows and outcome, for the caller's comparison (issue #161). */
  capture?: (c: { rows: Row[]; outcome: DailyOutcome }) => void;
}): StreamPlan {
  const r1 = (x: number) => Math.round(x * 1000) / 10;
  const single = p.top ? p.top.win : p.ref, singleScore = p.top ? p.top.score : p.refScore;
  const plan: StreamPlan = {
    adds_effective: p.effective, ...(p.addsLeft !== undefined ? { adds_left: p.addsLeft } : {}), adds_used: 0,
    no_moves_week_win_pct: Math.round(p.ref * 100), single_add_week_win_pct: Math.round(single * 100), plan_week_win_pct: Math.round(p.ref * 100),
    delta_points: 0, gain_over_single_points: r1(p.ref - single), steps: [], timeline: [],
  };
  const limit = Math.min(p.addsLeft ?? Infinity, p.maxSteps ?? Infinity);
  const each = (score: number | null): StreamPlan["each"] => (p.refOutcome.each
    ? { no_moves: r2(p.refScore), single_add: r2(singleScore), plan: r2(score ?? p.refScore), delta_categories: r2((score ?? p.refScore) - p.refScore), gain_over_single_categories: r2((score ?? p.refScore) - singleScore) }
    : undefined);
  const e0 = each(null);
  if (e0) plan.each = e0;
  if (!p.top || limit < 1 || !(p.top.score > p.refScore)) return plan;
  const nextDay = p.effective === "next_day";
  const dayOf = (start: string) => (nextDay ? addDays(start, -1) : start);
  const drop = p.top.f.drop;
  const between = (r: Row, from: string, to: string | undefined): Row => ({ ...r, dates: new Map([...r.dates].filter(([x]) => x >= from && (to === undefined || x < to))) });
  /** The roster with the spot held by each span in turn (the dropped player until the first), in the order the single add uses. */
  const build = (spans: Span[]): Row[] => (!nextDay && spans[0]!.start === p.playStart
    ? p.base.filter((r) => r !== drop)
    : p.base.map((r) => (r === drop ? between(r, "", spans[0]!.start) : r))
  ).concat(spans.map((x, i) => between(x.c, x.start, spans[i + 1]?.start)));
  const t0 = p.top.timing, start0 = nextDay ? addDays(t0.by, 1) : t0.by;
  const first: PlanState = { spans: [{ c: p.top.f.c, start: start0 }], used: new Set([p.top.f.c.entry.id]), score: p.top.score, win: p.top.win };
  const days = new Set(p.days);
  const options = (st: PlanState, gate?: (spans: Span[]) => boolean) => {
    const out: { spans: Span[]; c: Row; score: number }[] = [];
    const firstStart = st.spans[0]!.start, last = st.spans[st.spans.length - 1]!;
    for (const c of p.pool) {
      if (st.used.has(c.entry.id)) continue;
      const row: Row = { entry: c.entry, positions: c.positions, dates: new Map(c.games.filter((g) => g <= p.weekEnd).map((g) => [g, 1] as [string, number])), active: true };
      // Latest days first: of two equal timings the later one (the latest that loses nothing) is kept.
      for (const start of c.games.filter((g) => g <= p.weekEnd && days.has(g)).sort().reverse()) {
        let spans: Span[];
        if (dayOf(start) > dayOf(last.start)) spans = [...st.spans, { c: row, start }];
        else if (start >= p.playStart && start < firstStart) spans = [{ c: row, start }, ...st.spans];
        else continue;
        if (gate && !gate(spans)) continue;
        out.push({ spans, c: row, score: scoreOf(p.evaluate(build(spans), p.quick)) });
      }
    }
    return out;
  };
  let beam = [first], best = first;
  while (beam.length > 0 && best.spans.length < limit) {
    const next: PlanState[] = [];
    for (const st of beam) {
      if (st.spans.length >= limit) continue;
      let tried = 0;
      const last = st.spans[st.spans.length - 1]!;
      for (const o of options(st).sort((x, y) => y.score - x.score)) {
        if (tried >= PLAN_BEAM) break;
        const outcome = p.evaluate(build(o.spans), p.weeks), score = scoreOf(outcome);
        // No harmful (or idle) step: this branch of the plan ends. Each-category leagues: on expected categories won (issue #51).
        if (!(score > st.score)) { tried++; continue; }
        // Issue #85, the season check on the step that drops an earlier add: after the last step, that last add is dropped for
        // this one; before the first, this one is dropped for the old first. Passed over (for the next best) when that drop costs
        // more over the rest of the season than the step gains this matchup.
        const appended = o.spans[o.spans.length - 1]!.c === o.c;
        const [gone, kept] = appended ? [last.c, o.c] : [o.c, st.spans[0]!.c];
        if (p.seasonCheck && costsMoreThanItGains(p.laterCost?.(gone, kept), (score - st.score) * p.seasonCheck.unit, p.seasonCheck.weeksLeft)) continue;
        tried++;
        next.push({ spans: o.spans, used: new Set([...st.used, o.c.entry.id]), score, win: outcome.win });
      }
    }
    next.sort((x, y) => y.score - x.score);
    beam = next.slice(0, PLAN_BEAM);
    if (beam[0] && beam[0].score > best.score) best = beam[0];
  }
  // Issue #160: adds left after the plan stopped raising the measure are used for counted games, each step only while the plan stays
  // within VOLUME_TOLERANCE of the best it reached (and never below no moves); one that cannot be made says why, in one line.
  const gamesOf = (rows: Row[]) => p.days.reduce((t, d) => t + p.pickDay(rows, d).length, 0);
  const forGames = new Set<number>();
  let unused: string | undefined;
  if (p.extras !== false) {
    const tol = p.refOutcome.each ? VOLUME_TOLERANCE.categories : VOLUME_TOLERANCE.points;
    const floor = Math.max(best.score - tol, p.refScore);
    let g = gamesOf(build(best.spans));
    while (p.addsLeft !== undefined && best.spans.length < limit) {
      const cands = options(best, (sp2) => gamesOf(build(sp2)) > g).sort((x, y) => y.score - x.score);
      let took = false;
      for (const o of cands.slice(0, 3)) {
        if (o.score < floor - 1e-9) break;
        const outcome = p.evaluate(build(o.spans), p.weeks), score = scoreOf(outcome);
        if (score < floor) continue;
        const last = best.spans[best.spans.length - 1]!;
        const appended = o.spans[o.spans.length - 1]!.c === o.c;
        const [gone, kept] = appended ? [last.c, o.c] : [o.c, best.spans[0]!.c];
        if (p.seasonCheck && costsMoreThanItGains(p.laterCost?.(gone, kept), 0, p.seasonCheck.weeksLeft)) continue;
        best = { spans: o.spans, used: new Set([...best.used, o.c.entry.id]), score, win: outcome.win };
        forGames.add(o.c.entry.id);
        g = gamesOf(build(best.spans));
        took = true;
        break;
      }
      if (!took) break;
    }
    if (best.spans.length < limit && p.addsLeft !== undefined && p.maxSteps === undefined) {
      const more = options(best, (sp2) => gamesOf(build(sp2)) > g).sort((x, y) => y.score - x.score)[0];
      if (!more) unused = options(best).length > 0 ? "One streaming spot cannot take another counted game: no free agent plays more open-slot days than the streamer already does." : "No free agent has a game on a day after the last move.";
      else {
        const o = p.evaluate(build(more.spans), p.weeks), n = Math.round((gamesOf(build(more.spans)) - g) * 10) / 10;
        const cost = best.score - scoreOf(o);
        unused = `Another add would add ${n} counted game${n === 1 ? "" : "s"} but lower ${p.refOutcome.each ? `expected categories won by ${cost.toFixed(2)}` : `the week win chance by ${(cost * 100).toFixed(1)} points`}.`;
      }
    }
  }
  // The steps in date order, each with the plan up to and including it (the last streamer kept to the end of the period).
  const sp = best.spans;
  let prev: { win: number; outcome: DailyOutcome } = { win: p.ref, outcome: p.refOutcome };
  const outs: DailyOutcome[] = [];
  for (let i = 0; i < sp.length; i++) {
    const x = sp[i]!, end = sp[i + 1]?.start;
    const outcome = i === 0 && x.c === p.top.f.c ? p.top.outcome : p.evaluate(build(sp.slice(0, i + 1)), p.weeks);
    const holder = i === 0 ? drop : sp[i - 1]!.c;
    const later = i > 0 ? p.laterCost?.(holder!, x.c) : undefined;
    const timing = i === 0 && x.c === p.top.f.c ? stepTiming(t0)
      : moveTiming(holder ? between(holder, i === 0 ? "" : sp[i - 1]!.start, x.start) : null, x.start, p.firstAdd, p.playStart, nextDay, p.asOf, p.playStart, i > 0);
    plan.steps.push({
      date: dayOf(x.start), add: x.c.entry.name, drop: holder ? holder.entry.name : null,
      days_played: [...x.c.dates.keys()].filter((d) => d >= x.start && (end === undefined || d < end)).sort(),
      week_win_pct: Math.round(outcome.win * 100), delta_points: r1(outcome.win - prev.win), timing, ...effectOf(outcome, prev.outcome),
      ...(i === 0 ? p.dropInfo(x.c) : later ? { drop_cost: later } : {}),
      ...(forGames.has(x.c.entry.id) ? { for_games: true as const } : {}),
      ...(p.pool.find((q) => q.entry.id === x.c.entry.id)?.ownership ? { ownership: p.pool.find((q) => q.entry.id === x.c.entry.id)!.ownership } : {}),
      ...(p.pool.find((q) => q.entry.id === x.c.entry.id)?.risk ? { risk: p.pool.find((q) => q.entry.id === x.c.entry.id)!.risk! } : {}),
      ...(p.extras !== false && dayOf(x.start) > p.firstAdd ? { provisional: true as const } : {}),
    });
    outs.push(outcome);
    prev = { win: outcome.win, outcome };
  }
  // Issue #162: backups for each provisional step: players who play the day the step is made, the plan with him in place of the
  // planned streamer, best first. Only a player the plan does not already use.
  if (p.extras !== false) {
    const inPlan = new Set(sp.map((x) => x.c.entry.id));
    for (let i = 0; i < sp.length; i++) {
      const step = plan.steps[i]!;
      if (!step.provisional) continue;
      const x = sp[i]!;
      const ranked: { spans: Span[]; row: Row; own?: { pct_rostered?: number; pct_change?: number }; score: number }[] = [];
      for (const c of p.pool) {
        if (inPlan.has(c.entry.id) || !c.games.includes(x.start)) continue;
        const row: Row = { entry: c.entry, positions: c.positions, dates: new Map(c.games.filter((g) => g <= p.weekEnd).map((g) => [g, 1] as [string, number])), active: true };
        const spans = sp.map((s, j) => (j === i ? { c: row, start: s.start } : s));
        ranked.push({ spans, row, ...(c.ownership ? { own: c.ownership } : {}), score: scoreOf(p.evaluate(build(spans), p.quick)) });
      }
      const end = sp[i + 1]?.start;
      step.backups = ranked.sort((a, b) => b.score - a.score).slice(0, BACKUPS).map((b) => {
        const o = p.evaluate(build(b.spans.slice(0, i + 1)), p.weeks);
        const before = i === 0 ? { win: p.ref, outcome: p.refOutcome } : { win: outs[i - 1]!.win, outcome: outs[i - 1]! };
        const eff = effectOf(o, before.outcome);
        return {
          add: b.row.entry.name, days_played: [...b.row.dates.keys()].filter((d) => d >= x.start && (end === undefined || d < end)).sort(),
          week_win_pct: Math.round(o.win * 100), delta_points: r1(o.win - before.win), ...eff,
          vs_plan_points: r1(o.win - outs[i]!.win), ...(o.each && outs[i]!.each ? { vs_plan_categories: r2(o.each.score - outs[i]!.each!.score) } : {}),
          ...(b.own ? { ownership: b.own } : {}),
        };
      });
    }
    if (plan.steps.some((x) => x.provisional)) plan.provisional_note = "Only today's move is firm: later steps name players who may be taken or gone by then. Run it again on each day, with the current free agents and the adds you have left, and the remaining days are re-planned.";
  }
  const rows = build(sp);
  const holderOn = (date: string) => {
    let h: string | null = drop ? drop.entry.name : null;
    // Issue #57: before today the spot's holder is known only from the host's transaction date; otherwise the day is left blank.
    if (date < p.firstAdd && (h === null || !p.acquired?.has(h) || date < p.acquired.get(h)!)) h = null;
    for (const x of sp) if (date >= x.start) h = x.c.entry.name;
    return h;
  };
  const counted = new Map(p.days.map((date) => [date, new Set(p.pickDay(rows, date).map((r) => r.entry.name))]));
  const byName = new Map(rows.map((r) => [r.entry.name, r]));
  const adds = new Map(sp.map((x) => [dayOf(x.start), x.c.entry.name]));
  for (let date = p.weekStart; date <= p.weekEnd; date = addDays(date, 1)) {
    const holder = holderOn(date);
    const row = holder === null ? undefined : byName.get(holder);
    const state: StreamPlan["timeline"][number]["state"] = date < p.firstAdd ? "past"
      : holder !== null && counted.get(date)?.has(holder) ? "counted" : row && (row.dates.get(date) ?? 0) > 0 ? "not_counted" : "no_game";
    plan.timeline.push({ date, holder, state, ...(adds.has(date) ? { add: adds.get(date)! } : {}) });
  }
  if (p.extras !== false) {
    const by_day = p.days.map((date) => ({ date, no_moves: p.pickDay(p.base, date).length, plan: p.pickDay(rows, date).length }));
    const no = by_day.reduce((t, x) => t + x.no_moves, 0), pl = by_day.reduce((t, x) => t + x.plan, 0);
    plan.games = { by_day, no_moves: no, plan: pl, added: pl - no };
    if (unused) plan.unused_adds = unused;
  }
  p.capture?.({ rows, outcome: prev.outcome });
  plan.adds_used = plan.steps.length;
  plan.plan_week_win_pct = Math.round(best.win * 100);
  plan.delta_points = r1(best.win - p.ref);
  plan.gain_over_single_points = r1(best.win - single);
  const eb = each(best.score);
  if (eb) plan.each = eb;
  return plan;
}

// ---- trades and waivers in daily-lock leagues (issue #40) ----------------------------------------------------------

/** How a daily-lock league's moves are scored, in the owner's words (#40). Shown in the trade and waiver assumptions. */
export const DAILY_MOVES_NOTE = (slots: number, slotList?: string[]) =>
  `This league sets lineups daily, so each move is scored day by day: there is no fixed starter/bench line. ` +
  `Each day the players placed in the counted slots (your ${slots} starters${slotList ? `, by the league's slots ${slotList.join(" ")} and each player's positions` : ""}) count, and nobody else does that day: ` +
  `a bench player counts on days when he is placed in a counted slot because a player ahead of him has no game. Typical opponents are fielded the same way (positions ignored for them). ` +
  `Because every rostered player can count, roster spots matter: a side left with more players than the league's roster spots drops its lowest-valued player(s), and open roster spots are filled with replacement-level players, as could be added from waivers.`;
export const DAILY_FALLBACK_NOTE =
  "This league sets lineups daily, but the data has no day-by-day NBA schedule for these weeks, so moves are scored with the weekly model (each lineup player's games all week; a bench player counts for nothing).";

/**
 * The days of the week starting `start` for a daily-lock league: each player's game days with their weight (injury windows and
 * ramp-up applied). Undefined when there is no day-by-day schedule for that week.
 */
export function moveDays(snapshot: Snapshot, start: string | null, gamesFor: (team?: string) => number, length = 7): DailyWeek | undefined {
  const sched = snapshot.schedule?.days;
  if (!start || !sched) return undefined;
  const days = Array.from({ length }, (_, i) => addDays(start, i));
  if (!days.some((d) => sched[d] !== undefined)) return undefined;
  const byTeam = new Map<string, Map<string, number>>();
  const byEntry = new WeakMap<Entry, Map<string, number>>();
  const build = (team: string | undefined, av: Entry["avail"]) =>
    new Map(gameWeights(snapshot, team, start, gamesFor(team), av, days[days.length - 1]).games.filter((g) => g.w > 0).map((g) => [g.date, g.w] as const));
  const gamesOn = (e: Entry): Map<string, number> => {
    if (e.avail) {
      let m = byEntry.get(e);
      if (!m) byEntry.set(e, (m = build(e.team, e.avail)));
      return m;
    }
    const k = e.team ?? "";
    let m = byTeam.get(k);
    if (!m) byTeam.set(k, (m = build(e.team, undefined)));
    return m;
  };
  return { days, gamesOn };
}

/** The same days for typical opponents (no injuries: each player plays his team's games). */
export const opponentDays = (d: DailyWeek): OpponentDays => ({ days: d.days, on: (team) => d.gamesOn({ team } as Entry) });

/**
 * Issue #90: the typical opponents' days for a matchup with no opponent roster. In a daily-lock league with a day-by-day
 * schedule your side is fielded each day (#87), so the typical opponents are fielded the same way, as the waiver and trade
 * weeks already were (#40). Otherwise (weekly lock, or no days in the snapshot) undefined: weekly totals on both sides.
 */
export function typicalOpponentDays(
  input: { league: { lineup_lock?: string } }, snapshot: Snapshot, start: string | null, gamesFor: (team?: string) => number, length: number,
): OpponentDays | undefined {
  if (input.league.lineup_lock !== "daily") return undefined;
  const d = moveDays(snapshot, start, gamesFor, length);
  return d ? opponentDays(d) : undefined;
}
