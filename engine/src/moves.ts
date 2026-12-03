import { simulateWeeks, weeklyTotals, type WeeklyTotals } from "./matchup";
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
  /** Eligible positions as the league host shows them (PG SG SF PF C). Used only when the league has lineup slots. */
  positions?: string[];
  /** Injury or return window for this player (see availability.ts); reduces his games in a week. */
  avail?: import("./availability").Availability;
}

/** One scheduled week: games per team and the opponents the roster is simulated against. */
export interface WeekEnv {
  start: string | null; gamesFor: (team?: string) => number; opponents: WeeklyTotals[] | AnyTotals[];
  /** Games this player plays this week (injury windows and ramp-up applied). Default: his team's games. */
  gamesOf?: (e: Entry) => number;
}

/**
 * How a roster becomes a weekly win chance. Without one, the nine-category model in matchup.ts is used. A league with
 * another category list supplies its own (anycat.ts); everything else in this file is the same for both.
 */
export interface ScoreEngine {
  /** Categories this engine scores, in order. */
  codes: string[];
  totals(list: Entry[], gamesOf: (e: Entry) => number, slots: Slots): unknown;
  simulate(me: unknown, opponents: unknown[], o: { weeks: number; seed: number; slots: number; punt?: string[] }): { weekWin: number; categories: Record<string, number>; /** Points leagues only: expected week points of your side. */ expectedPoints?: number; /** With `punt`: weeks won with the punted categories counted as lost. */ puntWeekWin?: number };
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
}

export interface Score { weekWin: number; categories: Record<string, number>; /** Points leagues only: expected week points, averaged over the weeks. */ points?: number; /** With `env.punt`: weekly win chance with the punted categories counted as lost. */ puntWeekWin?: number }

/** Weekly win chance and per-category win chance of a roster, averaged over the environment's weeks. */
const lineupOf = (env: MoveEnv): Slots => env.slotList ?? env.slots;
/** The replacement-level filler fits any slot. */
const fillerOf = (env: MoveEnv): Entry => (env.slotList ? { ...env.replacement, positions: [ANY_POSITION] } : env.replacement);
const gamesIn = (w: WeekEnv) => (e: Entry): number => (w.gamesOf ? w.gamesOf(e) : w.gamesFor(e.team));

export function scoreRoster(roster: Entry[], env: MoveEnv, simWeeks = env.simWeeks): Score {
  const pad = Math.max(0, env.slots - roster.length);
  const list = pad > 0 ? [...roster, ...Array<Entry>(pad).fill(fillerOf(env))] : roster;
  let week = 0, pts: number | undefined, puntWin = 0;
  const punt = env.punt?.length ? { punt: env.punt } : {};
  const codes = env.engine?.codes ?? [...CATEGORIES];
  const cats: Record<string, number> = Object.fromEntries(codes.map((c) => [c, 0]));
  for (const w of env.weeks) {
    const r = env.engine
      ? env.engine.simulate(env.engine.totals(list, gamesIn(w), lineupOf(env)), w.opponents as unknown[], { weeks: simWeeks, seed: env.seed, slots: env.slots, ...punt })
      : simulateWeeks(
          weeklyTotals(list.map((p) => ({ averages: p.averages, games: gamesIn(w)(p), value: p.value, positions: p.positions })), lineupOf(env)),
          w.opponents as WeeklyTotals[], { weeks: simWeeks, seed: env.seed, slots: env.slots, ...punt });
    week += r.weekWin;
    puntWin += r.puntWeekWin ?? 0;
    if (r.expectedPoints !== undefined) pts = (pts ?? 0) + r.expectedPoints;
    for (const c of codes) cats[c]! += r.categories[c]!;
  }
  const n = env.weeks.length;
  for (const c of codes) cats[c]! /= n;
  return { weekWin: week / n, categories: cats, ...(pts !== undefined ? { points: pts / n } : {}), ...(env.punt?.length ? { puntWeekWin: puntWin / n } : {}) };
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
  /** delta minus dropOnlyDelta: what the added player contributes. Only moves where this and `delta` are above zero are ranked. */
  addDelta: number;
  categoryDelta: Record<string, number>;
  /** Points leagues: change in expected week points against the roster as it stands. */
  pointsDelta?: number;
}
/** bench-only: would not enter the lineup. no-gain-from-add: enters, but adds nothing beyond the drop. below-top: ranked worse than the moves shown. */
export interface Unranked {
  add: Entry; reason: "bench-only" | "no-gain-from-add" | "below-top" | "breaks-slot";
  /** For no-gain-from-add: the drop that served this add best (explanation only; ranking is unchanged). */ drop?: Entry | null;
  /** For breaks-slot: the required slots no player on the roster could fill after the best-on-paper move. */ empty_slots?: string[];
}

/** Does `entry` count in the lineup of `roster` (padded with the replacement player like scoreRoster)? Same pick as weeklyTotals. */
export function entersLineup(roster: Entry[], entry: Entry, env: MoveEnv): boolean {
  const pad = Math.max(0, env.slots - roster.length);
  const list = pad > 0 ? [...roster, ...Array<Entry>(pad).fill(fillerOf(env))] : roster;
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
 * Best add for each candidate (with the drop that serves it best), ranked by what the ADDED player contributes beyond
 * the drop itself. A candidate who would not enter the lineup, or whose gain is only the drop, is not ranked: its
 * numbers would be the effect of removing a player, identical for every such candidate.
 * Rank with a quick pass, then re-score the top few at full length so the reported numbers are steady.
 */
export function rankWaiverMoves(
  roster: Entry[], candidates: Entry[], env: MoveEnv,
  opts: { droppable?: Entry[]; top?: number; quickWeeks?: number } = {},
): { baseline: Score; moves: Move[]; unranked: Unranked[] } {
  const droppable = opts.droppable ?? roster;
  const top = opts.top ?? 8;
  const quick = opts.quickWeeks ?? Math.min(env.simWeeks, 3000);
  // Every drop to try; null = add with no drop, allowed only while a roster spot is open.
  const drops: (Entry | null)[] = [...droppable, ...((env.openSpots ?? 0) > 0 ? [null] : [])];
  const without = (drop: Entry | null) => (drop ? roster.filter((p) => p.id !== drop.id) : roster);
  const unranked: Unranked[] = [];
  // Weekly win chance of dropping each player alone, at the quick length (shared by every candidate). Key 0: nobody dropped.
  const dropOnlyQuick = new Map<number, number>();
  const dropOnlyAt = (drop: Entry | null, weeks: number, cache: Map<number, number>) => {
    const k = drop ? drop.id : 0;
    if (!cache.has(k)) cache.set(k, scoreRoster(without(drop), env, weeks).weekWin);
    return cache.get(k)!;
  };
  // Each candidate that would enter the lineup, with the drop that serves it best.
  const picks: { add: Entry; drop: Entry | null; win: number; addGain: number }[] = [];
  for (const add of candidates) {
    let pick: { add: Entry; drop: Entry | null; win: number } | null = null;
    let broke: string[] | null = null;
    let slotSafe = false; // some drop leaves every required slot fillable (best lineup fit after the move)
    for (const drop of drops) {
      const next = without(drop).concat(add);
      const empty = slotsBroken(roster, next, env);
      if (empty.length > 0) { broke = [...new Set([...(broke ?? []), ...empty])]; continue; }
      slotSafe = true;
      if (!entersLineup(next, add, env)) continue;
      const win = scoreRoster(next, env, quick).weekWin;
      if (!pick || win > pick.win || (win === pick.win && (drop?.value ?? -Infinity) < (pick.drop?.value ?? -Infinity))) pick = { add, drop, win };
    }
    if (!pick) { unranked.push(broke && !slotSafe ? { add, reason: "breaks-slot", empty_slots: broke } : { add, reason: "bench-only" }); continue; }
    const addGain = pick.win - dropOnlyAt(pick.drop, quick, dropOnlyQuick);
    if (addGain <= 0) { unranked.push({ add, reason: "no-gain-from-add", drop: pick.drop }); continue; }
    picks.push({ ...pick, addGain });
  }
  // Rank by what the add contributes, then re-score the best few at full length so the reported numbers are steady.
  picks.sort((a, b) => b.addGain - a.addGain);
  const baseline = scoreRoster(roster, env);
  const dropOnlyFull = new Map<number, number>();
  const moves: Move[] = [];
  for (const { add, drop } of picks) {
    if (moves.length >= top) { unranked.push({ add, reason: "below-top" }); continue; }
    const after = scoreRoster(without(drop).concat(add), env);
    const only = dropOnlyAt(drop, env.simWeeks, dropOnlyFull);
    const addDelta = after.weekWin - only;
    if (addDelta <= 0) { unranked.push({ add, reason: "no-gain-from-add", drop }); continue; }
    // A move that lowers the weekly win chance is never recommended, whatever the add contributes (#27).
    if (after.weekWin - baseline.weekWin <= 0) { unranked.push({ add, reason: "no-gain-from-add", drop }); continue; }
    moves.push({ add, drop, after, delta: after.weekWin - baseline.weekWin, dropOnlyDelta: only - baseline.weekWin, addDelta, categoryDelta: diff(after, baseline), ...(pointsDiff(after, baseline) !== undefined ? { pointsDelta: pointsDiff(after, baseline) } : {}) });
  }
  moves.sort((a, b) => b.addDelta - a.addDelta);
  return { baseline, moves, unranked };
}

export interface TradeResult { before: Score; after: Score; delta: number; categoryDelta: Record<string, number>; /** Points leagues: change in expected week points. */ pointsDelta?: number; /** Required slots nobody can fill after the trade (empty: none, or slots not checked). */ emptySlots: string[] }

/** What a trade does to one side: remove `give`, add `get`. */
export function evaluateTrade(roster: Entry[], give: Entry[], get: Entry[], env: MoveEnv): TradeResult {
  const giveIds = new Set(give.map((p) => p.id));
  const before = scoreRoster(roster, env);
  const next = roster.filter((p) => !giveIds.has(p.id)).concat(get);
  const after = scoreRoster(next, env);
  return { before, after, delta: after.weekWin - before.weekWin, categoryDelta: diff(after, before), ...(pointsDiff(after, before) !== undefined ? { pointsDelta: pointsDiff(after, before) } : {}), emptySlots: slotsBroken(roster, next, env) };
}

export interface Offer { give: Entry; get: Entry; mine: TradeResult; theirs: TradeResult }

/**
 * One-for-one offers between two rosters that raise the user's weekly win chance without lowering the other
 * team's (by more than `minTheirDelta`, default: not at all), best for the user first. A model of the two rosters only:
 * it knows nothing about what the other owner values.
 */
export function searchTrades(
  mine: Entry[], theirs: Entry[], env: MoveEnv, opts: { top?: number; minTheirDelta?: number; quickWeeks?: number } = {},
): Offer[] {
  const quick = opts.quickWeeks ?? Math.min(env.simWeeks, 2000);
  const minTheirs = opts.minTheirDelta ?? 0;
  const baseMine = scoreRoster(mine, env, quick).weekWin, baseTheirs = scoreRoster(theirs, env, quick).weekWin;
  const found: { give: Entry; get: Entry; dm: number; dt: number }[] = [];
  for (const give of mine)
    for (const get of theirs) {
      // Never offer a swap that moves no one across: the same player on both sides, or one you already have (issue #36).
      if (get.id === give.id || mine.some((p) => p.id === get.id) || theirs.some((p) => p.id === give.id)) continue;
      const nextMine = mine.filter((p) => p.id !== give.id).concat(get), nextTheirs = theirs.filter((p) => p.id !== get.id).concat(give);
      if (slotsBroken(mine, nextMine, env).length > 0 || slotsBroken(theirs, nextTheirs, env).length > 0) continue;
      const dm = scoreRoster(nextMine, env, quick).weekWin - baseMine;
      if (dm <= 0) continue;
      const dt = scoreRoster(nextTheirs, env, quick).weekWin - baseTheirs;
      if (dt >= minTheirs) found.push({ give, get, dm, dt });
    }
  found.sort((a, b) => b.dm - a.dm);
  return found.slice(0, opts.top ?? 5).map(({ give, get }) => ({
    give, get, mine: evaluateTrade(mine, [give], [get], env), theirs: evaluateTrade(theirs, [get], [give], env),
  }));
}
