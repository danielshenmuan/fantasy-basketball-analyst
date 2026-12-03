import type { Scenario, PlayerRef } from "./analyze";
import { addDays, gameWeights } from "./availability";
import { assignLineup, parsePositions, type Slots } from "./lineup";
import type { DailyWeek, Entry } from "./moves";
import type { OpponentDays } from "./matchup";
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
    candidates: { name: string; positions?: string | string[]; injury?: string; return_date?: string }[];
    /** Adds you have left this week. 0: ranked for information, but none can be made. */
    adds_left?: number;
    /** Allow an add with no drop (an open roster spot). */
    open_spot?: boolean;
    top?: number;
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
    moves: { add: string; drop: string | null; days_played: string[]; week_win_pct: number; delta_points: number; addable: boolean }[];
  };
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
  notes: string[];
}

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
export interface DailyOutcome { win: number; distribution?: number[]; expected?: { you: number; opponent: number }; categories?: Record<string, number> }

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
  input: { as_of?: string; league: { lineup_lock?: "daily" | "weekly" } },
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

  const toRow = (r: SideRow): Row => {
    const w = gameWeights(snapshot, r.entry.team, a.weekStart, a.gamesFor(r.entry.team), r.av, weekEnd);
    return { entry: r.entry, positions: r.positions, dates: new Map(w.games.map((g) => [g.date, g.w])), active: r.active };
  };
  const base = a.me.rows.map(toRow);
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
  const orows = a.opp ? a.opp.rows.map(toRow) : undefined;
  const oppFielded = () => {
    if (!orows) return undefined;
    const od = dayLineups(orows, false);
    let g = 0;
    for (let x = a.weekStart; x <= weekEnd; x = addDays(x, 1)) g += pickDay(orows, x, false).reduce((u, p) => u + p.player.r.dates.get(x)!, 0);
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
    for (let x = a.weekStart; x <= weekEnd; x = addDays(x, 1)) g += pickDay(base, x).reduce((s, p) => s + p.player.r.dates.get(x)!, 0);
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
    if (plainEval.outcome.categories && !plainEval.outcome.expected)
      out.categories_pct = Object.fromEntries(Object.entries(plainEval.outcome.categories).map(([k, v]) => [k, Math.round(v * 100)]));
    const cmp: DailyOutput["compare_with_weekly"] = {
      weekly_week_win_pct: Math.round(a.weeklyWin * 100), daily_week_win_pct: Math.round(plain * 100),
      your_games: games(a.me.chosen, base),
    };
    if (a.opp && orows) {
      const og = games(a.opp.chosen, orows, false);
      cmp.opponent_games = og;
      cmp.you_only_daily_week_win_pct = Math.round(evaluate(base, a.weeks, fullGames, null).win * 100);
    }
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
    if (!Array.isArray(s.candidates) || s.candidates.length === 0) throw new Error("daily.stream.candidates must list at least one available player");
    const ref = starts.size === 0 && benches.size === 0 ? baseEval.win : evaluate(base, a.weeks, fullGames).win;
    // A pickup is made now: it cannot play on days before as_of (nor before the days modelled).
    const firstAdd = a.asOf > days[0]! ? a.asOf : days[0]!;
    const quick = Math.min(a.weeks, 2500);
    const drops: (Row | null)[] = [...base.filter((r) => r.active), ...(s.open_spot ? [null] : [])];
    const found: { c: Row; drop: Row | null; win: number }[] = [];
    for (const c of s.candidates) {
      const h = resolvePlayer(c.name, snapshot.players);
      if (h.status !== "matched") { notes.push(`WARNING: streaming candidate "${c.name}" ${h.status === "ambiguous" ? "could be more than one player" : "was not found"}; skipped.`); continue; }
      const e = a.estimated.get(h.player.id);
      if (!e || base.some((r) => r.entry.id === e.id)) continue;
      const w = gameWeights(snapshot, e.team, a.weekStart, a.gamesFor(e.team), undefined, weekEnd);
      const row: Row = { entry: e, positions: parsePositions(c.positions), dates: new Map(w.games.filter((g) => g.date >= firstAdd).map((g) => [g.date, 1])), active: true };
      if (row.dates.size === 0) continue;
      let best: { drop: Row | null; win: number } | null = null;
      for (const drop of drops) {
        const rows = base.filter((r) => r !== drop).concat(row);
        const win = evaluate(rows, quick, fullGames).win;
        if (!best || win > best.win) best = { drop, win };
      }
      if (best) found.push({ c: row, ...best });
    }
    found.sort((x, y) => y.win - x.win);
    const top = found.slice(0, s.top ?? 5).map((f) => {
      const rows = base.filter((r) => r !== f.drop).concat(f.c);
      const win = evaluate(rows, a.weeks, fullGames).win;
      return { add: f.c.entry.name, drop: f.drop ? f.drop.entry.name : null, days_played: [...f.c.dates.keys()].sort(), win };
    }).sort((x, y) => y.win - x.win);
    out.streaming = {
      ...(s.adds_left !== undefined ? { adds_left: s.adds_left } : {}),
      add_date: firstAdd, baseline_week_win_pct: Math.round(ref * 100),
      moves: top.map((f) => ({
        add: f.add, drop: f.drop, days_played: f.days_played, week_win_pct: Math.round(f.win * 100),
        delta_points: Math.round((f.win - ref) * 1000) / 10, addable: s.adds_left === undefined || s.adds_left > 0,
      })),
    };
    notes.push("A streamer is added now and kept for the rest of the week; dropping him again, and the add that takes, are not modelled. Positions are checked only when the league has slots and you gave them.");
    if (s.adds_left === 0) notes.push("You have no adds left this week: these are shown for information only.");
  }
  return out;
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
