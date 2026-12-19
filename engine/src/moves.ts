import { simulateWeeks, weeklyTotals, type EachCategory, type WeeklyTotals } from "./matchup";
import { ANY_POSITION, pickLineup, unfilledSlots, type Slots } from "./lineup";
import type { AnyTotals } from "./anycat";
import { CATEGORIES, type SeasonAverages } from "./types";

/**
 * Moves are scored by what they do to the weekly win chance (D12): swap the players, re-run the same simulated weeks
 * (same seed, so the random draws are identical and only the roster differs), compare. No judgment: every number is a
 * difference between two simulations.
 */

/** A player as the simulation needs him. */
export interface Entry {
  id: number; name: string; averages: SeasonAverages; team?: string; value: number;
  /** How much history the estimate rests on (from estimateAverages). */
  confidence?: "high" | "medium" | "low" | "none";
  /** Games of history the estimate rests on (recency-weighted, capped per season). */
  effectiveGames?: number;
  /** Per-game base stats, for leagues scored on a category list other than the standard nine (anycat.ts). */
  base?: import("./anycat").PlayerBase;
  /** What the estimate rests on: windows, games in each, projected minutes, role change (issue #45, recent.ts). */
  basis?: import("./recent").PlayerBasis;
  /** Eligible positions as the league host shows them (PG SG SF PF C). Used only when the league has lineup slots. */
  positions?: string[];
  /** Injury or return window for this player (see availability.ts); reduces his games in a week. */
  avail?: import("./availability").Availability;
  /**
   * Issue #61: he sits in an injured-list slot until he returns. In a week he plays no game he takes no roster or lineup spot;
   * from the week he is back he is an active player like any other (in a daily-lock league the lowest-valued player past the
   * roster spots then sits out).
   */
  il?: boolean;
}

/** One scheduled week: games per team and the opponents the roster is simulated against. */
export interface WeekEnv {
  start: string | null; gamesFor: (team?: string) => number; opponents: WeeklyTotals[] | AnyTotals[];
  /** A matchup period longer than a week (issue #43): its length in weeks, for the luck. Absent: one week. */
  periodWeeks?: number;
  /** Games this player plays this week (injury windows and ramp-up applied). Default: his team's games. */
  gamesOf?: (e: Entry) => number;
  /**
   * Daily-lock leagues (issue #40): the week is scored day by day. There is no fixed starter/bench line: each day the players
   * placed in the counted slots (best by value among those whose team plays that day, positions respected with slot names)
   * count, and nobody else does that day. Absent: the weekly model (each lineup player's games all week).
   */
  daily?: DailyWeek;
}
export interface DailyWeek {
  /** The week's dates (YYYY-MM-DD). */
  days: string[];
  /** The days this player plays and his weight on each (1, the ramp share early in a return; 0-weight days left out). */
  gamesOn: (e: Entry) => Map<string, number>;
}

/**
 * How a roster becomes a weekly win chance. Without one, the nine-category model in matchup.ts is used. A league with
 * another category list supplies its own (anycat.ts); everything else in this file is the same for both.
 */
export interface ScoreEngine {
  /** Categories this engine scores, in order. */
  codes: string[];
  totals(list: Entry[], gamesOf: (e: Entry) => number, slots: Slots): unknown;
  /** Sum of two totals (daily-lock leagues add up the days). */
  plus(a: unknown, b: unknown): unknown;
  simulate(me: unknown, opponents: unknown[], o: { weeks: number; seed: number; slots: number; periodWeeks?: number; punt?: string[]; eachCategory?: EachCategory }): { weekWin: number; categories: Record<string, number>; /** Points leagues only: expected week points of your side. */ expectedPoints?: number; /** With `punt`: weeks won with the punted categories counted as lost. */ puntWeekWin?: number; /** Each-category leagues (issue #51). */ categoryTies?: Record<string, number>; each?: { wins: number; ties: number; score: number } };
}

export interface MoveEnv {
  /** Players who count each week. */
  slots: number;
  /** The league's lineup slots (["PG","SG","G",...]). When given, lineups are filled by position. `slots` is its length. */
  slotList?: string[];
  /** True when every roster player has positions, so a move that leaves a required slot empty can be detected and refused. */
  checkSlots?: boolean;
  /** Open active roster spots: an add needs no drop while one is open. */
  openSpots?: number;
  /** Weeks averaged together (this week, and next, ...). */
  weeks: WeekEnv[];
  simWeeks: number;
  seed: number;
  /** Fills a lineup spot nobody fills: the last player a league of this size would draft. */
  replacement: Entry;
  engine?: ScoreEngine;
  /** The user's stated punt categories (issue #38): scored as `puntWeekWin` beside the overall numbers, which do not change. */
  punt?: string[];
  /**
   * Daily-lock leagues only (#40): active roster spots. Every rostered player can be placed in a counted slot on some day, so
   * a side over this many drops its lowest-valued players and a side under it fills the open spots with replacement-level
   * players (as it could from waivers). Absent (weekly model): only the lineup spots are padded.
   */
  rosterSpots?: number;
  /**
   * Waivers (issue #72): the roster's real open spots (`count`, `roster_spots` minus active players) and what each is worth (the
   * top-5 free-agent average). Padding fills them first; any further spot (one a drop leaves) gets `replacement`.
   */
  openFill?: { entry: Entry; count: number };
  /** Simulated weeks per week for a quick screening pass (search, waiver ranking). Default: min(simWeeks, 2000 or 3000). */
  quickWeeks?: number;
  /**
   * Each-category leagues (issue #51): every category is its own win, loss or tie in the standings, so moves are scored by the
   * change in expected categories won (a tie worth `tieValue`), not by the week win chance. Absent: one win per week.
   */
  eachCategory?: EachCategory;
}

export interface Score {
  weekWin: number; categories: Record<string, number>; /** Points leagues only: expected week points, averaged over the weeks. */ points?: number; /** With `env.punt`: weekly win chance with the punted categories counted as lost. */ puntWeekWin?: number;
  /** Each-category leagues (issue #51): each category's tie chance, and expected categories won and tied a week (`score` = wins + tieValue x ties), averaged over the weeks. */
  ties?: Record<string, number>; each?: { wins: number; ties: number; score: number; tieValue: number };
}
/**
 * What moves are ranked by: the week win chance (one win per week), or expected categories won, a tie counted as the league
 * counts it (each-category leagues, issue #51).
 */
export const objective = (s: Score): number => s.each?.score ?? s.weekWin;

/** Weekly win chance and per-category win chance of a roster, averaged over the environment's weeks. */
const lineupOf = (env: MoveEnv): Slots => env.slotList ?? env.slots;
/** The replacement-level filler fits any slot. */
const fillerOf = (env: MoveEnv, e: Entry = env.replacement): Entry => (env.slotList ? { ...e, positions: [ANY_POSITION] } : e);
/** `pad` filler players: the roster's own open spots first (`env.openFill`, issue #72), then replacement-level players. */
const padding = (env: MoveEnv, pad: number): Entry[] => {
  const k = env.openFill ? Math.min(pad, env.openFill.count) : 0;
  return [...Array<Entry>(k).fill(fillerOf(env, env.openFill?.entry)), ...Array<Entry>(pad - k).fill(fillerOf(env))];
};
const gamesIn = (w: WeekEnv) => (e: Entry): number => (w.gamesOf ? w.gamesOf(e) : w.gamesFor(e.team));

const plusWeekly = (a: WeeklyTotals, b: WeeklyTotals): WeeklyTotals => {
  const o = { ...a };
  for (const k of Object.keys(o) as (keyof WeeklyTotals)[]) o[k] = a[k] + b[k];
  return o;
};
/** One side's totals for a week: the weekly model, or day by day in a daily-lock league (only the counted slots each day). */
function rosterTotals(list: Entry[], w: WeekEnv, env: MoveEnv): unknown {
  const one = (players: Entry[], gamesOf: (e: Entry) => number) => env.engine
    ? env.engine.totals(players, gamesOf, lineupOf(env))
    : weeklyTotals(players.map((p) => ({ averages: p.averages, games: gamesOf(p), value: p.value, positions: p.positions })), lineupOf(env));
  if (!w.daily) return one(list, gamesIn(w));
  const on = list.map((p) => w.daily!.gamesOn(p));
  let tot: unknown;
  for (const day of w.daily.days) {
    const playing: Entry[] = [], weight = new Map<Entry, number>();
    list.forEach((p, i) => { const g = on[i]!.get(day) ?? 0; if (g > 0) { playing.push(p); weight.set(p, g); } });
    if (playing.length === 0) continue;
    const t = one(playing, (p) => weight.get(p)!);
    tot = tot === undefined ? t : env.engine ? env.engine.plus(tot, t) : plusWeekly(tot as WeeklyTotals, t as WeeklyTotals);
  }
  return tot ?? one([], () => 0);
}

/**
 * Issue #81, daily-lock weeks: the first day of the week an injured-list player is back (his return date, or his first game when
 * no return date is known); undefined when he is out all week.
 */
function backOn(e: Entry, w: WeekEnv): string | undefined {
  const days = w.daily!.days;
  if (e.avail) { const r = e.avail.returnDate; return r === null ? undefined : days.find((d) => d >= r); }
  const on = w.daily!.gamesOn(e);
  return days.find((d) => (on.get(d) ?? 0) > 0);
}
/** Issue #81: injured-list players back on some day of the environment's daily weeks. */
const returning = (roster: Entry[], env: MoveEnv): Entry[] => roster.filter((e) => e.il && env.weeks.some((w) => w.daily && backOn(e, w) !== undefined));

/**
 * Daily-lock leagues: who the roster-size rule leaves off a roster (its lowest-valued players past the roster spots) and how
 * many open spots it fills with replacement-level players. Weekly model, or no roster spots set: nothing.
 * Issue #81: injured-list players who come back count: `filled` is the spots open once they are back, `back` names them and
 * `sit` the players then left off (lowest-valued first), beyond `dropped` (left off all along).
 */
export function rosterFit(roster: Entry[], env: MoveEnv): { dropped: Entry[]; filled: number; back: Entry[]; sit: Entry[] } {
  if (env.rosterSpots === undefined || !env.weeks.some((w) => w.daily)) return { dropped: [], filled: 0, back: [], sit: [] };
  const spots = env.rosterSpots;
  const active = roster.filter((e) => !e.il), back = returning(roster, env);
  const past = (list: Entry[]) => (list.length > spots ? [...list].sort((a, b) => b.value - a.value).slice(spots) : []);
  const dropped = past(active);
  const gone = new Set(dropped);
  const sit = back.length ? past([...active, ...back]).filter((e) => !gone.has(e)) : [];
  return { dropped, filled: Math.max(0, spots - active.length - back.length), back, sit };
}

/** The players a roster fields: padded to the lineup with replacement-level players (daily leagues: sized to the roster spots). */
function fielded(roster: Entry[], env: MoveEnv): Entry[] {
  let r = roster, size = env.slots;
  if (env.rosterSpots !== undefined && env.weeks.some((w) => w.daily)) {
    if (r.length > env.rosterSpots) r = [...r].sort((a, b) => b.value - a.value).slice(0, env.rosterSpots);
    size = Math.max(size, env.rosterSpots);
  }
  const pad = Math.max(0, size - r.length);
  return pad > 0 ? [...r, ...padding(env, pad)] : r;
}

/** The roster a week fields (issue #61): a player on the injured list counts only in a week he plays (never without a schedule). */
const activeIn = (roster: Entry[], w: WeekEnv): Entry[] => (roster.some((e) => e.il) ? roster.filter((e) => !e.il || (w.start !== null && gamesIn(w)(e) > 0)) : roster);

/**
 * A week's totals for a roster with injured-list players. Weekly model: a player on the injured list counts in a week he plays.
 * Daily-lock weeks (issue #81): day by day. Until an injured player's return day his roster spot is free, so the bench and any open
 * spot play; from that day he is active and the roster-size rule leaves the lowest-valued players past the roster spots off.
 */
function ilWeekTotals(roster: Entry[], w: WeekEnv, env: MoveEnv): unknown {
  if (!w.daily || env.rosterSpots === undefined) return rosterTotals(fielded(activeIn(roster, w), env), w, env);
  const active = roster.filter((e) => !e.il), il = roster.filter((e) => e.il).map((e) => ({ e, from: backOn(e, w) }));
  // Days grouped by who is back (the return days split the week).
  const groups = new Map<string, { list: Entry[]; days: string[] }>();
  for (const day of w.daily.days) {
    const back = il.filter((x) => x.from !== undefined && x.from <= day).map((x) => x.e);
    const key = back.map((e) => e.id).join(",");
    if (!groups.has(key)) groups.set(key, { list: fielded([...active, ...back], env), days: [] });
    groups.get(key)!.days.push(day);
  }
  let tot: unknown;
  for (const g of groups.values()) {
    const t = rosterTotals(g.list, { ...w, daily: { days: g.days, gamesOn: w.daily.gamesOn } }, env);
    tot = tot === undefined ? t : env.engine ? env.engine.plus(tot, t) : plusWeekly(tot as WeeklyTotals, t as WeeklyTotals);
  }
  return tot;
}

export function scoreRoster(roster: Entry[], env: MoveEnv, simWeeks = env.simWeeks): Score {
  const all = roster.some((e) => e.il) ? undefined : fielded(roster, env);
  let week = 0, pts: number | undefined, puntWin = 0;
  const punt = { ...(env.punt?.length ? { punt: env.punt } : {}), ...(env.eachCategory ? { eachCategory: env.eachCategory } : {}) };
  let each: { wins: number; ties: number; score: number } | undefined;
  let ties: Record<string, number> | undefined;
  const codes = env.engine?.codes ?? [...CATEGORIES];
  const cats: Record<string, number> = Object.fromEntries(codes.map((c) => [c, 0]));
  for (const w of env.weeks) {
    const mine = all ? rosterTotals(all, w, env) : ilWeekTotals(roster, w, env);
    const pw = w.periodWeeks && w.periodWeeks !== 1 ? { periodWeeks: w.periodWeeks } : {};
    const r: ReturnType<ScoreEngine["simulate"]> = env.engine
      ? env.engine.simulate(mine, w.opponents as unknown[], { weeks: simWeeks, seed: env.seed, slots: env.slots, ...pw, ...punt })
      : simulateWeeks(mine as WeeklyTotals, w.opponents as WeeklyTotals[], { weeks: simWeeks, seed: env.seed, slots: env.slots, ...pw, ...punt });
    week += r.weekWin;
    puntWin += r.puntWeekWin ?? 0;
    if (r.expectedPoints !== undefined) pts = (pts ?? 0) + r.expectedPoints;
    for (const c of codes) cats[c]! += r.categories[c]!;
    if (r.each) {
      each = { wins: (each?.wins ?? 0) + r.each.wins, ties: (each?.ties ?? 0) + r.each.ties, score: (each?.score ?? 0) + r.each.score };
      ties ??= Object.fromEntries(codes.map((c) => [c, 0]));
      for (const c of codes) ties[c]! += (r.categoryTies as Record<string, number> | undefined)?.[c] ?? 0;
    }
  }
  const n = env.weeks.length;
  for (const c of codes) cats[c]! /= n;
  if (ties) for (const c of codes) ties[c]! /= n;
  return {
    weekWin: week / n, categories: cats, ...(pts !== undefined ? { points: pts / n } : {}), ...(env.punt?.length ? { puntWeekWin: puntWin / n } : {}),
    ...(each ? { each: { wins: each.wins / n, ties: each.ties / n, score: each.score / n, tieValue: env.eachCategory!.tieValue }, ties: ties! } : {}),
  };
}

const diff = (a: Score, b: Score): Record<string, number> =>
  Object.fromEntries(Object.keys(a.categories).map((c) => [c, a.categories[c]! - b.categories[c]!]));
/** Change in expected week points (points leagues only). */
const pointsDiff = (a: Score, b: Score): number | undefined => (a.points !== undefined && b.points !== undefined ? a.points - b.points : undefined);

export interface Move {
  /** `drop` is null when an open roster spot (or an injured-list slot) means nobody has to go. */
  add: Entry; drop: Entry | null; after: Score;
  /** Weekly win chance gained against the roster as it stands. */
  delta: number;
  /** What dropping that player alone would do (nobody added; his lineup spot goes to the next player). */
  dropOnlyDelta: number;
  /** The roster's score with that player dropped and nobody added. */
  dropOnly: Score;
  /** delta minus dropOnlyDelta: what the added player contributes. Only moves where this and `delta` are above zero are ranked. */
  addDelta: number;
  categoryDelta: Record<string, number>;
  /** Points leagues: change in expected week points against the roster as it stands. */
  pointsDelta?: number;
}
/**
 * bench-only: would not enter the lineup. no-gain-from-add: the move does not raise your score. drop-helps: the move raises it,
 * but only because the player dropped is removed (dropping him with nobody added does as well); issue #71: never "no gain".
 * below-top: ranked worse than the moves shown.
 */
export interface Unranked {
  add: Entry; reason: "bench-only" | "no-gain-from-add" | "drop-helps" | "below-top" | "breaks-slot";
  /** For no-gain-from-add: the drop that served this add best (explanation only; ranking is unchanged). */ drop?: Entry | null;
  /** For breaks-slot: the required slots no player on the roster could fill after the best-on-paper move. */ empty_slots?: string[];
}

/**
 * Issue #187: waiver moves rank by total gain (`delta`), so a no-drop add into an open spot with a bigger gain ranks above a
 * swap with a smaller one, however much the swap's add contributes beyond its drop. Ties go to the bigger add effect.
 */
export const byTotalGain = (a: { delta: number; addDelta: number }, b: { delta: number; addDelta: number }): number => b.delta - a.delta || b.addDelta - a.addDelta;

/** Does `entry` count in the lineup of `roster` (padded with the replacement player like scoreRoster)? Same pick as weeklyTotals. */
export function entersLineup(roster: Entry[], entry: Entry, env: MoveEnv): boolean {
  const pad = Math.max(0, env.slots - roster.length);
  const list = pad > 0 ? [...roster, ...padding(env, pad)] : roster;
  // Daily-lock league: he counts if, on some day of some week, he is placed in one of the counted slots.
  if (env.weeks.some((w) => w.daily)) {
    const list = fielded(roster, env);
    if (!list.includes(entry)) return false;
    return env.weeks.some((w) => {
      if (!w.daily) return false;
      const on = new Map(list.map((p) => [p, w.daily!.gamesOn(p)]));
      return w.daily.days.some((day) => {
        if (!(on.get(entry)!.get(day)! > 0)) return false;
        const playing = list.filter((p) => (on.get(p)!.get(day) ?? 0) > 0).map((p) => ({ p, value: p.value, positions: p.positions, games: 1 }));
        return pickLineup(playing, lineupOf(env)).some((s) => s.p === entry);
      });
    });
  }
  const seatable = list.map((p) => ({ p, value: p.value, positions: p.positions, games: Math.max(...env.weeks.map((w) => gamesIn(w)(p))) }));
  return pickLineup(seatable, lineupOf(env)).some((s) => s.p === entry);
}

/** Slots left with nobody to fill them after a roster change, compared with before. Empty when slots are not checked. */
export function slotsBroken(before: Entry[], after: Entry[], env: MoveEnv): string[] {
  if (!env.slotList || !env.checkSlots) return [];
  const b = unfilledSlots(before, env.slotList), a = unfilledSlots(after, env.slotList);
  return a.length > b.length ? a : [];
}

/**
 * Best add for each candidate (with the drop that serves it best), ranked by the move's total gain (`delta`: the change
 * against the roster as it stands; issue #187, Daniel's call). A candidate who would not enter the lineup, or whose gain is
 * only the drop (what the ADDED player contributes beyond the drop is zero or less), is not ranked: its numbers would be the
 * effect of removing a player, identical for every such candidate.
 * Rank with a quick pass, then re-score the top few at full length so the reported numbers are steady.
 */
export function rankWaiverMoves(
  roster: Entry[], candidates: Entry[], env: MoveEnv,
  opts: {
    droppable?: Entry[]; top?: number; quickWeeks?: number;
    /**
     * Issue #173: with more candidates than `keep`, every candidate is first measured the same way on `weeks` simulated weeks (a
     * shorter run), and only the `keep` best adds go on to the usual measurement. The others are listed as not ranked, with the
     * reason the screen found ("below-top" for those that helped, but less).
     */
    screen?: { keep: number; weeks: number };
  } = {},
): { baseline: Score; moves: Move[]; unranked: Unranked[]; /** The candidates measured in full (all of them when no screen ran). */ kept: Entry[] } {
  const droppable = opts.droppable ?? roster;
  const top = opts.top ?? 8;
  const quick = opts.quickWeeks ?? env.quickWeeks ?? Math.min(env.simWeeks, 3000);
  // Every drop to try; null = add with no drop, allowed only while a roster spot is open.
  // ANA-258: while a roster spot is open, an add goes into it with nobody dropped. Measured against a drop, the open spot kept
  // its top-5 free-agent filler, so every drop move counted a second, free pickup and beat the plain add. A drop (to make room
  // again, or to stream) is the next add's move: the group of adds re-ranks with the spot filled, within the adds left.
  const drops: (Entry | null)[] = (env.openSpots ?? 0) > 0 ? [null] : [...droppable];
  const without = (drop: Entry | null) => (drop ? roster.filter((p) => p.id !== drop.id) : roster);
  // Issue #71: dropping a player and adding nobody leaves his roster spot empty. In a daily-lock league the roster-size rule
  // fills open spots with replacement-level players; the freed spot must not be filled that way, or "what the add contributes"
  // is measured against a free replacement player and a real gain reads as none. The fillers the roster already had stay.
  const dropEnv = (drop: Entry | null): MoveEnv => (drop && env.rosterSpots !== undefined && roster.length <= env.rosterSpots ? { ...env, rosterSpots: env.rosterSpots - 1 } : env);
  const dropOnlyScore = (drop: Entry | null, weeks: number, cache: Map<number, Score>) => {
    const k = drop ? drop.id : 0;
    if (!cache.has(k)) cache.set(k, scoreRoster(without(drop), dropEnv(drop), weeks));
    return cache.get(k)!;
  };
  const dropOnlyAt = (drop: Entry | null, weeks: number, cache: Map<number, Score>) => objective(dropOnlyScore(drop, weeks, cache));
  type Pick = { add: Entry; drop: Entry | null; win: number; addGain: number };
  /** Each candidate that would enter the lineup, with the drop that serves it best, at `weeks` simulated weeks. */
  const measure = (cands: Entry[], weeks: number, unranked: Unranked[]): Pick[] => {
    // Weekly win chance of dropping each player alone, at this length (shared by every candidate). Key 0: nobody dropped.
    const dropOnlyQuick = new Map<number, Score>();
    const picks: Pick[] = [];
    for (const add of cands) {
      let pick: { add: Entry; drop: Entry | null; win: number } | null = null;
      let broke: string[] | null = null;
      let slotSafe = false; // some drop leaves every required slot fillable (best lineup fit after the move)
      for (const drop of drops) {
        const next = without(drop).concat(add);
        const empty = slotsBroken(roster, next, env);
        if (empty.length > 0) { broke = [...new Set([...(broke ?? []), ...empty])]; continue; }
        slotSafe = true;
        if (!entersLineup(next, add, env)) continue;
        const win = objective(scoreRoster(next, env, weeks));
        if (!pick || win > pick.win || (win === pick.win && (drop?.value ?? -Infinity) < (pick.drop?.value ?? -Infinity))) pick = { add, drop, win };
      }
      if (!pick) { unranked.push(broke && !slotSafe ? { add, reason: "breaks-slot", empty_slots: broke } : { add, reason: "bench-only" }); continue; }
      const addGain = pick.win - dropOnlyAt(pick.drop, weeks, dropOnlyQuick);
      if (addGain <= 0) { unranked.push({ add, reason: pick.win > dropOnlyAt(null, weeks, dropOnlyQuick) ? "drop-helps" : "no-gain-from-add", drop: pick.drop }); continue; }
      picks.push({ ...pick, addGain });
    }
    // Issue #187: by total gain (the baseline is the same for every pick, so the score after the move orders them).
    return picks.sort((a, b) => b.win - a.win || b.addGain - a.addGain);
  };
  const unranked: Unranked[] = [];
  let kept = candidates;
  if (opts.screen && candidates.length > opts.screen.keep) {
    const screened = measure(candidates, Math.min(quick, opts.screen.weeks), unranked);
    kept = screened.slice(0, opts.screen.keep).map((p) => p.add);
    for (const p of screened.slice(opts.screen.keep)) unranked.push({ add: p.add, reason: "below-top" });
  }
  const picks = measure(kept, quick, unranked);
  // Rank by total gain, then re-score the best few at full length so the reported numbers are steady.
  const baseline = scoreRoster(roster, env);
  const dropOnlyFull = new Map<number, Score>();
  const moves: Move[] = [];
  for (const { add, drop } of picks) {
    if (moves.length >= top) { unranked.push({ add, reason: "below-top" }); continue; }
    const after = scoreRoster(without(drop).concat(add), env);
    const only = dropOnlyAt(drop, env.simWeeks, dropOnlyFull);
    const addDelta = objective(after) - only;
    if (addDelta <= 0) { unranked.push({ add, reason: objective(after) > objective(baseline) ? "drop-helps" : "no-gain-from-add", drop }); continue; }
    // A move that lowers the weekly win chance is never recommended, whatever the add contributes (#27).
    if (objective(after) - objective(baseline) <= 0) { unranked.push({ add, reason: "no-gain-from-add", drop }); continue; }
    moves.push({ add, drop, after, delta: objective(after) - objective(baseline), dropOnlyDelta: only - objective(baseline), dropOnly: dropOnlyScore(drop, env.simWeeks, dropOnlyFull), addDelta, categoryDelta: diff(after, baseline), ...(pointsDiff(after, baseline) !== undefined ? { pointsDelta: pointsDiff(after, baseline) } : {}) });
  }
  moves.sort(byTotalGain);
  return { baseline, moves, unranked, kept };
}

/**
 * Issue #82: a roster with `over` more active players than its roster spots must drop that many before anything else. Each active
 * player is tried as the drop (a drop that leaves a required slot empty is skipped), cheapest first: the legal roster's score,
 * against the roster scored with room for everyone (`reference`). Several over: the cheapest drop, then again on what is left.
 */
export function rankForcedDrops(roster: Entry[], over: number, env: MoveEnv): { drops: Entry[]; options: { drop: Entry; after: Score; cost: number }[]; reference: Score } {
  const active = roster.filter((e) => !e.il).length;
  const room = (extra: number): MoveEnv => (env.rosterSpots !== undefined ? { ...env, rosterSpots: env.rosterSpots + extra } : env);
  const reference = scoreRoster(roster, env.rosterSpots !== undefined ? { ...env, rosterSpots: Math.max(env.rosterSpots, active) } : env);
  let cur = roster, options: { drop: Entry; after: Score; cost: number }[] = [];
  const drops: Entry[] = [];
  for (let k = 0; k < over; k++) {
    const left = over - k - 1;
    const tried = cur.filter((e) => !e.il).flatMap((d) => {
      const next = cur.filter((p) => p.id !== d.id);
      if (slotsBroken(cur, next, env).length > 0) return [];
      const after = scoreRoster(next, room(left));
      return [{ drop: d, after, cost: objective(after) - objective(reference) }];
    }).sort((a, b) => b.cost - a.cost || a.drop.value - b.drop.value);
    if (tried.length === 0) break;
    if (k === 0) options = tried;
    drops.push(tried[0]!.drop);
    cur = cur.filter((p) => p.id !== tried[0]!.drop.id);
  }
  return { drops, options, reference };
}

export interface TradeResult {
  before: Score; after: Score; delta: number; categoryDelta: Record<string, number>; /** Points leagues: change in expected week points. */ pointsDelta?: number; /** Required slots nobody can fill after the trade (empty: none, or slots not checked). */ emptySlots: string[];
  /** Daily-lock leagues: what the roster-size rule does because of the trade (players left off, open spots filled), beyond what it already did before. */
  rosterRule?: { dropped: string[]; filled: number };
  /** Issue #81, daily-lock leagues: injured-list players back during the horizon, and who then sits (past the roster spots, lowest-valued first). */
  onReturn?: { back: string[]; over: number; sit: string[] };
}

/** What a trade does to one side: remove `give`, add `get`. */
/**
 * `afterEnv` (issue #226): the weeks the roster after the trade plays, when they differ from `env`'s (the user's real schedule
 * meets the trade partner, whose roster the trade changes too). Default: `env`.
 */
export function evaluateTrade(roster: Entry[], give: Entry[], get: Entry[], env: MoveEnv, afterEnv: MoveEnv = env): TradeResult {
  const giveIds = new Set(give.map((p) => p.id));
  const before = scoreRoster(roster, env);
  const next = roster.filter((p) => !giveIds.has(p.id)).concat(get);
  const after = scoreRoster(next, afterEnv);
  const fb = rosterFit(roster, env), fa = rosterFit(next, env);
  const wasDropped = new Set(fb.dropped.map((p) => p.id));
  const dropped = fa.dropped.filter((p) => !wasDropped.has(p.id)).map((p) => p.name), filled = Math.max(0, fa.filled - fb.filled);
  // Issue #81: once the injured players are back, who sits on the roster after the trade.
  const onReturn = fa.back.length && fa.sit.length ? { back: fa.back.map((p) => p.name), over: fa.sit.length, sit: fa.sit.map((p) => p.name) } : undefined;
  return {
    before, after, delta: objective(after) - objective(before), categoryDelta: diff(after, before), ...(pointsDiff(after, before) !== undefined ? { pointsDelta: pointsDiff(after, before) } : {}), emptySlots: slotsBroken(roster, next, env),
    ...(dropped.length || filled ? { rosterRule: { dropped, filled } } : {}),
    ...(onReturn ? { onReturn } : {}),
  };
}

/** Issue #106: a swap gains the user a real amount: more than nothing, and at least `minGain`. */
export const swapGains = (dm: number, minGain = 0): boolean => dm > 0 && dm >= minGain;
/**
 * Issue #106: a swap is fair to the other team when it does not lower theirs (below `minTheirs`), or lowers it by at most
 * `fairCost` and by less than it raises the user's (`dm`).
 */
export const swapFair = (dm: number, dt: number, minTheirs = 0, fairCost = 0): boolean => dt >= minTheirs || (minTheirs - dt <= fairCost && minTheirs - dt < dm);

export interface Offer {
  /** The first player of each side (one-for-one: the only one). */
  give: Entry; get: Entry;
  /** Issue #120: every player of each side (packages have up to `maxPlayers`). */
  gives: Entry[]; gets: Entry[];
  mine: TradeResult; theirs: TradeResult;
}

/** Issue #120: the most players a side of a searched package may have, and how many candidates per side the package pass keeps. */
export const MAX_PACKAGE_PLAYERS = 3;
const PACKAGE_GIVES = 4, PACKAGE_GETS = 5;

/** All subsets of `xs` with 1..max members, smallest first. */
function subsets<T>(xs: T[], max: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, cur: T[]) => {
    if (cur.length) out.push(cur.slice());
    if (cur.length === max) return;
    for (let i = start; i < xs.length; i++) { cur.push(xs[i]!); rec(i + 1, cur); cur.pop(); }
  };
  rec(0, []);
  return out.sort((a, b) => a.length - b.length);
}

/**
 * Offers between two rosters that raise the user's weekly win chance by at least `minGain` (default: any
 * amount) without lowering the other team's (by more than `minTheirDelta`, default: not at all). Issue #106: with `fairCost`,
 * a swap that costs the other team at most `fairCost` and less than it gains the user is an offer too (a near-fair swap a
 * real manager would propose); its `other_team` change says what it costs them. Best for the user first. A model of the
 * two rosters only: it knows nothing about what the other owner values.
 *
 * Issue #120: `score` is the user's own measure (the stated punt: kept categories only); offers are screened and ranked by its
 * change, and the overall change stays in `mine.delta`. `give` / `get` (player ids) restrict the offers: every offer gives at
 * least one of `give` and gets at least one of `get`. `maxPlayers` (2 or 3) adds packages of up to that many players a side,
 * built from the best few players of each side in the one-for-one pass (and every `give` / `get` player).
 */
export function searchTrades(
  mine: Entry[], theirs: Entry[], env: MoveEnv,
  opts: { top?: number; minTheirDelta?: number; minGain?: number; fairCost?: number; quickWeeks?: number; stats?: SearchStats; nearMiss?: number; holdOut?: (get: Entry) => boolean;
    score?: (s: Score) => number; give?: number[]; get?: number[]; maxPlayers?: number; /** Issue #215: players never offered to you (listed Doubtful). */ skipGet?: Set<number>;
    /** Issue #226: the other team's weeks (real opponents of theirs), when not `env`'s. */
    theirEnv?: MoveEnv;
    /** Issue #226: your weeks after a swap that leaves the other team with `nextTheirs` (used when re-scoring at full length). */
    afterEnv?: (nextTheirs: Entry[]) => MoveEnv } = {},
): Offer[] {
  const tEnv = opts.theirEnv ?? env;
  const quick = opts.quickWeeks ?? env.quickWeeks ?? Math.min(env.simWeeks, 2000);
  const minTheirs = opts.minTheirDelta ?? 0;
  const minGain = opts.minGain ?? 0, fairCost = opts.fairCost ?? 0;
  const mineScore = opts.score ?? objective;
  const maxPlayers = Math.max(1, Math.min(MAX_PACKAGE_PLAYERS, Math.floor(opts.maxPlayers ?? 1)));
  const giveSet = opts.give?.length ? new Set(opts.give) : undefined, getSet = opts.get?.length ? new Set(opts.get) : undefined;
  // Issue #106: an offer gains the user a real amount, and costs the other team nothing, or a little and less than the user gains.
  const gains = (dm: number) => swapGains(dm, minGain);
  const fair = (dm: number, dt: number) => swapFair(dm, dt, minTheirs, fairCost);
  const baseMine = mineScore(scoreRoster(mine, env, quick)), baseTheirs = objective(scoreRoster(theirs, tEnv, quick));
  type Found = { gives: Entry[]; gets: Entry[]; dm: number; dt: number };
  const found: Found[] = [];
  const near: Found[] = [];
  // Issue #60: swaps for a player held out (low confidence) are never offers; the best few are listed apart.
  const heldOut: Found[] = [];
  let pairs = 0, slotBlocked = 0, helpYou = 0, tooSmall = 0;
  const bestGive = new Map<number, number>(), bestGet = new Map<number, number>();
  const note = (m: Map<number, number>, id: number, v: number) => m.set(id, Math.max(m.get(id) ?? -Infinity, v));
  const tryOne = (gives: Entry[], gets: Entry[]) => {
    const giveIds = new Set(gives.map((p) => p.id)), getIds = new Set(gets.map((p) => p.id));
    // Never offer a swap that moves no one across: the same player on both sides, or one you already have (issue #36).
    if (gets.some((g) => giveIds.has(g.id) || mine.some((p) => p.id === g.id)) || gives.some((g) => theirs.some((p) => p.id === g.id))) return;
    // Issue #61: players on an injured list count in their rosters' scores but are not offered in the search.
    if (gives.some((p) => p.il) || gets.some((p) => p.il)) return;
    if (opts.skipGet && gets.some((p) => opts.skipGet!.has(p.id))) return;
    if (giveSet && !gives.some((p) => giveSet.has(p.id))) return;
    if (getSet && !gets.some((p) => getSet.has(p.id))) return;
    pairs++;
    const nextMine = mine.filter((p) => !giveIds.has(p.id)).concat(gets), nextTheirs = theirs.filter((p) => !getIds.has(p.id)).concat(gives);
    if (slotsBroken(mine, nextMine, env).length > 0 || slotsBroken(theirs, nextTheirs, env).length > 0) { slotBlocked++; return; }
    // Issue #245: the screen scores your side the way the full re-score does (the weeks you meet the partner see their new roster).
    const dm = mineScore(scoreRoster(nextMine, opts.afterEnv ? opts.afterEnv(nextTheirs) : env, quick)) - baseMine;
    if (gives.length === 1 && gets.length === 1) { note(bestGive, gives[0]!.id, dm); note(bestGet, gets[0]!.id, dm); }
    if (dm <= 0) return;
    helpYou++;
    if (!gains(dm)) { tooSmall++; return; }
    const dt = objective(scoreRoster(nextTheirs, tEnv, quick)) - baseTheirs;
    if (fair(dm, dt)) {
      // Issue #60: a player held out goes apart only when the swap helps both sides; one that costs them is not listed.
      if (!gets.some((g) => opts.holdOut?.(g))) found.push({ gives, gets, dm, dt });
      else if (dt >= minTheirs) heldOut.push({ gives, gets, dm, dt });
    }
    else if (opts.nearMiss !== undefined && dt >= minTheirs - opts.nearMiss) near.push({ gives, gets, dm, dt });
  };
  for (const give of mine) for (const get of theirs) tryOne([give], [get]);
  if (maxPlayers > 1) {
    // Issue #120: packages from the best few players of each side in the one-for-one pass, plus every player asked for.
    const pick = (side: Entry[], best: Map<number, number>, asked: Set<number> | undefined, n: number) => {
      const ranked = side.filter((p) => !p.il && best.has(p.id)).sort((a, b) => best.get(b.id)! - best.get(a.id)!);
      const askedFirst = asked ? side.filter((p) => asked.has(p.id) && !p.il) : [];
      return [...askedFirst, ...ranked.filter((p) => !asked?.has(p.id)).slice(0, n)];
    };
    const G = subsets(pick(mine, bestGive, giveSet, PACKAGE_GIVES), maxPlayers), T = subsets(pick(theirs, bestGet, getSet, PACKAGE_GETS), maxPlayers);
    for (const gs of G) for (const ts of T) if (gs.length > 1 || ts.length > 1) tryOne(gs, ts);
  }
  found.sort((a, b) => b.dm - a.dm);
  // Re-score twice as many as asked for at full length; keep only those that still gain you enough and stay fair to them, best for you first.
  const top = opts.top ?? 5;
  const nextOf = (gives: Entry[], gets: Entry[]) => { const ids = new Set(gets.map((p) => p.id)); return theirs.filter((p) => !ids.has(p.id)).concat(gives); };
  const full = (list: Found[]): Offer[] => list.map(({ gives, gets }) => ({ give: gives[0]!, get: gets[0]!, gives, gets,
    mine: evaluateTrade(mine, gives, gets, env, opts.afterEnv ? opts.afterEnv(nextOf(gives, gets)) : env), theirs: evaluateTrade(theirs, gets, gives, tEnv) }));
  const gainOf = (o: Offer) => mineScore(o.mine.after) - mineScore(o.mine.before);
  const holds = (o: Offer) => gains(gainOf(o)) && fair(gainOf(o), o.theirs.delta);
  const kept = full(found.slice(0, top * 2)).filter(holds).sort((a, b) => gainOf(b) - gainOf(a));
  const offers = kept.slice(0, top);
  if (opts.stats) {
    const st = opts.stats;
    Object.assign(st, {
      pairs, slotBlocked, helpYou, tooSmall, minGain, helpBoth: found.filter((x) => x.dt >= minTheirs).length, costThem: found.filter((x) => x.dt < minTheirs).length,
      rescored: Math.min(found.length, top * 2), held: kept.length, nearMisses: [],
    });
    if (opts.holdOut) {
      // The best swap for each player held out (one line per player), at most 3 players.
      heldOut.sort((a, b) => b.dm - a.dm);
      const room = Math.min(3, top);
      const key = (x: Found) => x.gets.map((p) => p.id).join("+");
      const best = heldOut.filter((x, i) => heldOut.findIndex((y) => key(y) === key(x)) === i).slice(0, room * 2);
      st.heldOut = full(best).filter((o) => holds(o) && o.theirs.delta >= minTheirs).sort((a, b) => gainOf(b) - gainOf(a)).slice(0, room);
    }
    // Issue #52: when the list is short, the best swaps that help you but cost them a little (issue #106: as much as or more than they gain you), re-scored at full length. Never offers.
    if (opts.nearMiss !== undefined && offers.length < top) {
      near.sort((a, b) => b.dm - a.dm);
      const room = Math.min(3, top - offers.length);
      st.nearMisses = full(near.slice(0, room * 2)).filter((o) => gains(gainOf(o)) && !fair(gainOf(o), o.theirs.delta) && o.theirs.delta >= minTheirs - opts.nearMiss!)
        .sort((a, b) => gainOf(b) - gainOf(a)).slice(0, room);
    }
  }
  return offers;
}

/** What the trade search looked at (issue #52), filled by `searchTrades` when asked. */
export interface SearchStats {
  /** One-for-one swaps scored. */
  pairs: number;
  /** Swaps left out because a required lineup slot would be empty on either side. */
  slotBlocked: number;
  /** Swaps that raise your week win chance (quick screening pass). */
  helpYou: number;
  /** Issue #106: of those, the ones that gain you less than `minGain` (too little to propose), and that bar. */
  tooSmall?: number;
  minGain?: number;
  /** Of the rest, the ones that do not lower the other team's (quick screening pass). */
  helpBoth: number;
  /** Issue #106: and the ones that lower it a little, by less than they gain you (quick screening pass). Offers too. */
  costThem?: number;
  /** Of those, how many were re-scored at full length, and how many still helped both. */
  rescored: number;
  held: number;
  /** Swaps that help you but lower the other team's week win chance a little, by as much as or more than they gain you. Not offers. */
  nearMisses: Offer[];
  /** Issue #60: swaps that help both but bring you a player held out (low confidence): the best for each such player, best for you first, at most 3. Not offers. */
  heldOut?: Offer[];
}
