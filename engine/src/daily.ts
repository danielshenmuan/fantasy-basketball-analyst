import type { Scenario, PlayerRef } from "./analyze";
import { addDays, gameWeights } from "./availability";
import { assignLineup, parsePositions, slotCount, type Slots } from "./lineup";
import { expectedOver, type CategoryStatus } from "./catstatus";
import { buildPool, parseTargets, resolveAvailability, scaleEntry, DOUBTFUL_SHARE, type CandidateList, type PoolInfo, type UserAvailability } from "./pool";
import type { RoleChange } from "./recent";
import { CATEGORIES } from "./types";
import { parseCategories } from "./anycat";
import type { DailyWeek, Entry } from "./moves";
import type { EachCategoryResult, OpponentDays } from "./matchup";
import { categoryScores, eachOut, r2, type EachCategoryOut } from "./eachcat";
import { resolvePlayer, type Snapshot } from "./snapshot";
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
    candidates?: { name: string; positions?: string | string[]; injury?: string; return_date?: string }[];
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
    top?: number;
    /** When an add can play: "same_day" (default) or "next_day". Overrides `league.adds_effective`. */
    adds_effective?: "same_day" | "next_day";
  };
}

export interface DailyOutput {
  from: string;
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
    moves: ({ add: string; drop: string | null; days_played: string[]; week_win_pct: number; delta_points: number; addable: boolean } & MoveEffect & PickInfo)[];
    /** With `candidate_lists` (issue #48): how the pool was built. For the JSON only. */
    pool?: PoolInfo;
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
  steps: ({ date: string; add: string; drop: string | null; days_played: string[]; week_win_pct: number; delta_points: number } & MoveEffect & PickInfo)[];
  /**
   * Every day of the matchup period: who holds the streaming spot (the player step one drops, or null for an open spot, until the
   * first add plays), and how he stands that day. `add`: the name added that day (the day the move is made). Empty with no steps.
   */
  timeline: { date: string; holder: string | null; state: "past" | "counted" | "not_counted" | "no_game"; add?: string }[];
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
}

/**
 * About the player a move adds (issue #47). `role_change`: his minutes moved by a measured amount lately (issue #45).
 * `expected`: with the matchup's category status, his expected totals over the days he plays for you in each category still in
 * play or swing (FG% / FT%: his percentage and attempts), to set beside the gap in `category_status`.
 */
export interface PickInfo { role_change?: RoleChange; expected?: Record<string, number> }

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
const scoreOf = (o: DailyOutcome): number => o.each?.score ?? o.win;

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
  /** One day's lineup. Your side: forced starts first, benches out. A lineup set on the site that day: only those players. */
  const pickDay = (rows: Row[], day: string, mine = true) => {
    const set = (mine ? mySet : oppSet).get(day);
    const avail = rows.filter((r) => r.active && (r.dates.get(day) ?? 0) > 0 && (!set || set.has(r.entry.id)) && !(mine && benches.get(r.entry.id)?.has(day)))
      .map((r) => ({ r, value: r.entry.value + (mine && starts.get(r.entry.id)?.has(day) ? BIG : 0), positions: r.positions, games: r.dates.get(day)! }));
    return assignLineup(avail, a.lineupSlots);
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
  if (out.rough) notes.push("Less than a third of the lineup's games are left. Luck was measured on whole weeks and scaled down for the part left, so these numbers are rougher.");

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
      const weekly = gamesIn(chosen.map((c) => rows.find((r) => r.entry.id === c.entry.id)!).filter((r) => r.active));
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
    notes.push(`The weekly matchup number counts each lineup player's games all week; the week win chance with daily lineups fields the best lineup every day, so bench players start on days when starters have no game (you: ${cmp.your_games.from_bench >= 0 ? "+" : ""}${cmp.your_games.from_bench} games${cmp.opponent_games ? `, opponent: ${cmp.opponent_games.from_bench >= 0 ? "+" : ""}${cmp.opponent_games.from_bench} games` : ""}). ${a.opp ? "Both rosters are fielded day by day. " : "No opponent roster was given: the typical opponents are weekly totals, so this number favours you; give the real opponent. "}See compare_with_weekly.`);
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
      return evaluate(base, a.weeks, fullGamesOf(), oppFielded()).win;
    };
    const asSet = winWith(true, true), yourBest = winWith(false, true), best = winWith(false, false);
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
    notes.push(`Lineups as set on the site: ${v.as_set_week_win_pct}% to win the week; with your best lineup each day ${v.your_best_week_win_pct}%; with both sides at their best each day ${v.best_week_win_pct}%. ${missed.length > 0 ? `${missed.length} day(s) have a starter slot left to a player with no game while a benched player has one: see set_vs_best.missed.` : "No day has a starter slot left to a player with no game while a benched player has one."} This is a measurement only: the lineup is not changed.`);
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
    const withAdd = (drop: Row | null, add: Row) => (nextDay
      ? base.map((r) => (r === drop ? keepUntil(r, playStart) : r))
      : base.filter((r) => r !== drop)).concat(add);
    const quick = Math.min(a.weeks, 2500);
    const drops: (Row | null)[] = [...base.filter((r) => r.active), ...(s.open_spot ? [null] : [])];
    const found: { c: Row; drop: Row | null; score: number }[] = [];
    /** Every candidate found, for the plan's later steps: his team's game days in the period. */
    const pool: { entry: Entry; positions?: string[]; games: string[] }[] = [];
    let simulated = 0;
    for (const c of candidates) {
      const h = resolvePlayer(c.name, snapshot.players);
      if (h.status !== "matched") { notes.push(`WARNING: streaming candidate "${c.name}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}; skipped.`); continue; }
      if (avail.exclude.has(h.player.id)) continue;
      const e0 = a.estimated.get(h.player.id);
      if (!e0 || base.some((r) => r.entry.id === e0.id)) continue;
      const e = avail.doubtful.has(e0.id) ? scaleEntry(e0, DOUBTFUL_SHARE) : e0;
      const w = leftOnly(e.team, gameWeights(snapshot, e.team, a.weekStart, a.gamesFor(e.team), undefined, weekEnd).games);
      const row: Row = { entry: e, positions: parsePositions(c.positions), dates: new Map(w.filter((g) => g.date >= playStart).map((g) => [g.date, 1])), active: true };
      pool.push({ entry: e, positions: row.positions, games: w.map((g) => g.date) });
      if (row.dates.size === 0) continue;
      simulated++;
      let best: { drop: Row | null; score: number } | null = null;
      for (const drop of drops) {
        const rows = withAdd(drop, row);
        const score = scoreOf(evaluate(rows, quick, fullGames).outcome);
        if (!best || score > best.score) best = { drop, score };
      }
      if (best) found.push({ c: row, ...best });
    }
    found.sort((x, y) => y.score - x.score);
    const top = found.slice(0, s.top ?? 5).map((f) => {
      const rows = withAdd(f.drop, f.c);
      const o = evaluate(rows, a.weeks, fullGames).outcome;
      return { add: f.c.entry.name, drop: f.drop ? f.drop.entry.name : null, days_played: [...f.c.dates.keys()].sort(), win: o.win, score: scoreOf(o), outcome: o, f, rows };
    }).sort((x, y) => y.score - x.score);
    const live = a.categoryStatus?.filter((x) => x.status !== "decided").map((x) => x.category);
    const pickInfo = (e: Entry, daysPlayed: string[]): PickInfo => ({
      ...(e.basis?.role_change ? { role_change: e.basis.role_change } : {}),
      ...(live?.length ? { expected: expectedOver(e.averages, daysPlayed.length, live) } : {}),
    });
    out.streaming = {
      ...(s.adds_left !== undefined ? { adds_left: s.adds_left } : {}),
      add_date: firstAdd, baseline_week_win_pct: Math.round(ref * 100), ...(refOutcome.each ? { baseline_expected_categories: r2(refScore) } : {}),
      moves: top.map((f) => ({
        add: f.add, drop: f.drop, days_played: f.days_played, week_win_pct: Math.round(f.win * 100),
        delta_points: Math.round((f.win - ref) * 1000) / 10, addable: s.adds_left === undefined || s.adds_left > 0, ...effectOf(f.outcome, refOutcome),
        ...pickInfo(f.f.c.entry, f.days_played),
      })),
      ...(poolInfo ? { pool: { ...poolInfo, simulated } } : {}),
    };
    out.stream_plan = streamPlan({
      ref, refScore, refOutcome, top: top[0], addsLeft: s.adds_left, effective, firstAdd, playStart, weekStart: a.weekStart, weekEnd, days, pool, quick, weeks: a.weeks,
      evaluate: (rows, n) => evaluate(rows, n, fullGames).outcome, pickDay: (rows, date) => pickDay(rows, date).map((p) => p.player.r),
    });
    // Each step's added player (issue #47): role change and expected totals over the days he plays for you.
    const entryOf = new Map(pool.map((x) => [x.entry.name, x.entry]));
    for (const st of out.stream_plan.steps) { const e = entryOf.get(st.add); if (e) Object.assign(st, pickInfo(e, st.days_played)); }
    notes.push("A streamer is added now and kept for the rest of the week; dropping him again, and the add that takes, are not modelled. Positions are checked only when the league has slots and you gave them.");
    if (s.adds_left === 0) notes.push("You have no adds left this week: these are shown for information only.");
  }
  return out;
}

/**
 * Issue #46: with both sides held to the weekly model's lineups the daily simulation must give the weekly number; more than this
 * many points apart means the daily-vs-weekly gap is not explained by the bench games (`compare_with_weekly.consistent`).
 */
export const CONSISTENCY_POINTS = 3;

/** A move's effect beside its week win chance (issue #46): `o` minus `ref`, from the same simulated weeks. */
function effectOf(o: DailyOutcome, ref: DailyOutcome): MoveEffect {
  if (o.expected && ref.expected) return { expected_points_delta: Math.round((o.expected.you - ref.expected.you) * 10) / 10 };
  if (!o.categories || !ref.categories) return {};
  const points = { categories_delta_points: Object.fromEntries(Object.keys(o.categories).map((k) => [k, Math.round((o.categories![k]! - (ref.categories![k] ?? 0)) * 1000) / 10])) };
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

interface PlanState { rows: Row[]; streamer: Row; start: string; addDay: string; win: number; score: number; outcome: DailyOutcome; used: Set<number>; steps: StreamPlan["steps"]; spans: { name: string; start: string; addDay: string }[] }

/**
 * The multi-day streaming plan (issue #44), step by step: step one is the best single add; then, while adds are left, the best
 * swap of the plan's streamer for another candidate on a later day (every later day and candidate scored on the same fixed-seed
 * simulated weeks, the quick size first, the chosen one at full size). A step that does not raise the week win chance ends it.
 */
function streamPlan(p: {
  ref: number; refScore: number; refOutcome: DailyOutcome;
  top?: { add: string; drop: string | null; days_played: string[]; win: number; score: number; outcome: DailyOutcome; f: { c: Row; drop: Row | null }; rows: Row[] };
  addsLeft?: number; effective: "same_day" | "next_day"; firstAdd: string; playStart: string; weekStart: string; weekEnd: string; days: string[];
  pool: { entry: Entry; positions?: string[]; games: string[] }[]; quick: number; weeks: number;
  evaluate: (rows: Row[], weeks: number) => DailyOutcome; pickDay: (rows: Row[], date: string) => Row[];
}): StreamPlan {
  const r1 = (x: number) => Math.round(x * 1000) / 10;
  const single = p.top ? p.top.win : p.ref, singleScore = p.top ? p.top.score : p.refScore;
  const plan: StreamPlan = {
    adds_effective: p.effective, ...(p.addsLeft !== undefined ? { adds_left: p.addsLeft } : {}), adds_used: 0,
    no_moves_week_win_pct: Math.round(p.ref * 100), single_add_week_win_pct: Math.round(single * 100), plan_week_win_pct: Math.round(p.ref * 100),
    delta_points: 0, gain_over_single_points: r1(p.ref - single), steps: [], timeline: [],
  };
  const limit = p.addsLeft ?? Infinity;
  const each = (b: PlanState | null): StreamPlan["each"] => (p.refOutcome.each
    ? { no_moves: r2(p.refScore), single_add: r2(singleScore), plan: r2(b ? b.score : p.refScore), delta_categories: r2((b ? b.score : p.refScore) - p.refScore), gain_over_single_categories: r2((b ? b.score : p.refScore) - singleScore) }
    : undefined);
  const e0 = each(null);
  if (e0) plan.each = e0;
  if (!p.top || limit < 1 || !(p.top.score > p.refScore)) return plan;
  const nextDay = p.effective === "next_day";
  const first: PlanState = {
    rows: p.top.rows, streamer: p.top.f.c, start: p.playStart, addDay: p.firstAdd, win: p.top.win, score: p.top.score, outcome: p.top.outcome,
    used: new Set([p.top.f.c.entry.id]),
    steps: [{ date: p.firstAdd, add: p.top.add, drop: p.top.drop, days_played: p.top.days_played, week_win_pct: Math.round(p.top.win * 100), delta_points: r1(p.top.win - p.ref), ...effectOf(p.top.outcome, p.refOutcome) }],
    spans: [{ name: p.top.add, start: p.playStart, addDay: p.firstAdd }],
  };
  const swaps = (st: PlanState) => {
    const out: { rows: Row[]; c: Row; start: string; day: string; score: number }[] = [];
    for (const day of p.days) {
      if (day <= st.addDay) continue;
      const start = nextDay ? addDays(day, 1) : day;
      if (start > p.weekEnd) break;
      const kept: Row = { ...st.streamer, dates: new Map([...st.streamer.dates].filter(([x]) => x < start)) };
      const rest = st.rows.filter((r) => r !== st.streamer).concat(kept);
      for (const c of p.pool) {
        if (st.used.has(c.entry.id)) continue;
        const dates = new Map(c.games.filter((g) => g >= start && g <= p.weekEnd).map((g) => [g, 1] as [string, number]));
        if (dates.size === 0) continue;
        const row: Row = { entry: c.entry, positions: c.positions, dates, active: true };
        const rows = rest.concat(row);
        out.push({ rows, c: row, start, day, score: scoreOf(p.evaluate(rows, p.quick)) });
      }
    }
    return out;
  };
  let beam = [first], best = first;
  while (beam.length > 0 && best.steps.length < limit) {
    const next: PlanState[] = [];
    for (const st of beam) {
      if (st.steps.length >= limit) continue;
      const cand = swaps(st).sort((x, y) => y.score - x.score).slice(0, PLAN_BEAM);
      for (const c of cand) {
        const outcome = p.evaluate(c.rows, p.weeks), win = outcome.win, score = scoreOf(outcome);
        // No harmful (or idle) step: this branch of the plan ends. Each-category leagues: on expected categories won (issue #51).
        if (!(score > st.score)) continue;
        const prev = st.spans[st.spans.length - 1]!;
        next.push({
          rows: c.rows, streamer: c.c, start: c.start, addDay: c.day, win, score, outcome, used: new Set([...st.used, c.c.entry.id]),
          steps: [...st.steps, { date: c.day, add: c.c.entry.name, drop: prev.name, days_played: [...c.c.dates.keys()].sort(), week_win_pct: Math.round(win * 100), delta_points: r1(win - st.win), ...effectOf(outcome, st.outcome) }],
          spans: [...st.spans, { name: c.c.entry.name, start: c.start, addDay: c.day }],
        });
      }
    }
    next.sort((x, y) => y.score - x.score);
    beam = next.slice(0, PLAN_BEAM);
    if (beam[0] && beam[0].score > best.score) best = beam[0];
  }
  // The days each streamer played: the days before the next one starts.
  for (let i = 0; i < best.steps.length - 1; i++) {
    const end = best.spans[i + 1]!.start;
    best.steps[i]!.days_played = best.steps[i]!.days_played.filter((x) => x < end);
  }
  const holderOn = (date: string) => {
    let h: string | null = best.steps[0]!.drop;
    for (const s of best.spans) if (date >= s.start) h = s.name;
    return h;
  };
  const counted = new Map(p.days.map((date) => [date, new Set(p.pickDay(best.rows, date).map((r) => r.entry.name))]));
  const byName = new Map(best.rows.map((r) => [r.entry.name, r]));
  const adds = new Map(best.spans.map((s) => [s.addDay, s.name]));
  for (let date = p.weekStart; date <= p.weekEnd; date = addDays(date, 1)) {
    const holder = holderOn(date);
    const row = holder === null ? undefined : byName.get(holder);
    const state: StreamPlan["timeline"][number]["state"] = date < p.firstAdd ? "past"
      : holder !== null && counted.get(date)?.has(holder) ? "counted" : row && (row.dates.get(date) ?? 0) > 0 ? "not_counted" : "no_game";
    plan.timeline.push({ date, holder, state, ...(adds.has(date) ? { add: adds.get(date)! } : {}) });
  }
  plan.adds_used = best.steps.length;
  plan.steps = best.steps;
  plan.plan_week_win_pct = Math.round(best.win * 100);
  plan.delta_points = r1(best.win - p.ref);
  plan.gain_over_single_points = r1(best.win - single);
  const eb = each(best);
  if (eb) plan.each = eb;
  return plan;
}

// ---- trades and waivers in daily-lock leagues (issue #40) ----------------------------------------------------------

/** How a daily-lock league's moves are scored, in the owner's words (#40). Shown in the trade and waiver assumptions. */
export const DAILY_MOVES_NOTE = (slots: number, slotList?: string[]) =>
  `This league sets lineups daily (league.lineup_lock), so each move is scored day by day: there is no fixed starter/bench line. ` +
  `Each day the players placed in the counted slots (your ${slots} starters${slotList ? `, by the league's slots ${slotList.join(" ")} and each player's positions` : ""}) count, and nobody else does that day: ` +
  `a bench player counts on days when he is placed in a counted slot because a player ahead of him has no game. Typical opponents are fielded the same way (positions ignored for them). ` +
  `Because every rostered player can count, roster spots matter: a side left with more players than the league's roster spots drops its lowest-valued player(s), and open roster spots are filled with replacement-level players, as could be added from waivers.`;
export const DAILY_FALLBACK_NOTE =
  "This league sets lineups daily (league.lineup_lock), but the data has no day-by-day NBA schedule for these weeks, so moves are scored with the weekly model (each lineup player's games all week; a bench player counts for nothing). Pass schedule_days to score them day by day.";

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
