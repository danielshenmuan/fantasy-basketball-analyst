import { WEEKLY_LUCK, WEEKLY_LUCK_PCT, type SideProgress, type WeeklyTotals } from "./matchup";
import type { Category } from "./types";
import { baseOf, categoryParts, categoryValue, isLowerCategory, neededStats, plusAny, ratioKeys, type AnyTotals, type BaseKey, type BaseTotals } from "./anycat";
import { BASE_LUCK_SHARE } from "./lucktable";

/**
 * Decided / in play / swing (issue #47): can anything still change a category this matchup? Labelled by a reachability test, not
 * by the win chance alone. For each category the side behind gets the best realistic pickups for that stat (free agents, for all
 * their games left, within the adds left) and the matchup is re-simulated; when even then it stays under the measured cutoff,
 * and enough of the period has been played (the early-period guard), the category is decided. A category out of reach at four
 * standard deviations of luck is decided at any point. Everything else is in play; a close category that the best move shifts
 * by SWING_MOVE_POINTS or more is a swing category. When unsure: in play.
 *
 * Thresholds measured on 2025-26 per-category outcomes (engine/scripts/category-status-backtest.ts, docs/category-status.md),
 * with the real stats of the chosen pickups added to the side behind: the smallest guard and the largest cutoff for which, in
 * every cell (share played at or above the guard, quoted chance below the cutoff) with 0, 1 or 3 pickups, the side behind won at
 * most 2% of the time. It came out at most 1.5%. Before a third of the period, quotes under 1% still flipped 4% to 8% of the time.
 */
export const DECIDED_CUTOFF = 0.01;
/** Share of the period's lineup games played (the smaller of the two sides') before any category can be called decided. */
export const DECIDED_MIN_SHARE_PLAYED = 0.35;
/** Out of reach: the side behind cannot close the gap even with this many standard deviations of luck on the games left. */
export const OUT_OF_REACH_SD = 4;
/** Swing: a close category (owner's definition, issue #47) that the best move shifts by at least this many points. */
export const SWING_LOW = 0.3, SWING_HIGH = 0.7, SWING_MOVE_POINTS = 5;
/** Pickups the reachability test may use when the adds left are not given. */
export const DEFAULT_TEST_ADDS = 3;

export type CategoryState = "decided" | "in_play" | "swing";
export interface CategoryStatus {
  /** The category code (the standard nine, or any code of a custom list, issue #54). */
  category: string;
  status: CategoryState;
  /** Decided categories: who has it. */
  decided_for?: "you" | "opponent";
  /** "out_of_reach": no luck on the games left closes it. "reach_test": the best pickups for the side behind leave it under the cutoff. */
  reason?: "out_of_reach" | "reach_test";
  /** Whole percent: your chance to win it now. */
  win_pct: number;
  /**
   * Whole percent: your chance with the best pickups for this stat made by the side behind (by you when you are behind, by the
   * opponent when you lead). Absent when no pickup can be made (no adds, or turnovers, which a pickup only adds to).
   */
  reach_pct?: number;
  /** The current gap (live score): your total minus the opponent's (percentage points for FG% / FT%; for TO, more is worse for you). */
  gap: number;
  /**
   * Issue #273: each side's expected final total this matchup (banked plus the games left, no luck): one decimal, percentages in
   * percent (FG% 47.3), ratios to two decimals. `attempts`: for a percentage category, each side's expected attempts (FGA, FTA, ...),
   * since a percentage moves by volume.
   */
  projected?: { you: number; opponent: number };
  attempts?: { you: number; opponent: number };
}

/** Category -> the totals behind it. */
const KEY: Record<Category, keyof WeeklyTotals | "fg" | "ft"> = {
  PTS: "pts", REB: "reb", AST: "ast", STL: "stl", BLK: "blk", "3PM": "fg3m", TO: "tov", "FG%": "fg", "FT%": "ft",
};

export const plusTotals = (a: WeeklyTotals, b: WeeklyTotals): WeeklyTotals => {
  const o = { ...a };
  for (const k of Object.keys(o) as (keyof WeeklyTotals)[]) o[k] = a[k] + b[k];
  return o;
};

/** The expected final value of a category for one side: banked plus the games left. */
export function expectedFinal(c: Category, s: SideProgress): number {
  const k = KEY[c];
  if (k === "fg") { const a = s.banked.fga + s.remaining.fga; return a > 0 ? (s.banked.fgm + s.remaining.fgm) / a : 0; }
  if (k === "ft") { const a = s.banked.fta + s.remaining.fta; return a > 0 ? (s.banked.ftm + s.remaining.ftm) / a : 0; }
  return s.banked[k] + s.remaining[k];
}
/** The live gap in a category: you minus the opponent (FG% / FT% in percentage points). */
export function liveGap(c: Category, me: WeeklyTotals, opp: WeeklyTotals): number {
  const k = KEY[c];
  const pct = (m: number, a: number) => (a > 0 ? m / a : 0);
  if (k === "fg") return Math.round((pct(me.fgm, me.fga) - pct(opp.fgm, opp.fga)) * 1000) / 10;
  if (k === "ft") return Math.round((pct(me.ftm, me.fta) - pct(opp.ftm, opp.fta)) * 1000) / 10;
  return Math.round((me[k] - opp[k]) * 10) / 10;
}

/**
 * The best `k` pickups for a side in one category, from a pool of free agents' expected totals over their games left: the
 * highest totals for a counting stat, the ones that raise the side's final percentage most for FG% / FT% (greedy). Turnovers:
 * none (a pickup only adds turnovers).
 */
export function bestAdds(c: Category, side: SideProgress, pool: WeeklyTotals[], k: number): WeeklyTotals[] {
  if (k <= 0 || pool.length === 0 || c === "TO") return [];
  const key = KEY[c];
  if (key !== "fg" && key !== "ft") return [...pool].sort((a, b) => b[key] - a[key]).slice(0, k).filter((x) => x[key] > 0);
  const m = key === "fg" ? "fgm" : "ftm", at = key === "fg" ? "fga" : "fta";
  let M = side.banked[m] + side.remaining[m], A = side.banked[at] + side.remaining[at];
  const left = pool.slice(), out: WeeklyTotals[] = [];
  for (let i = 0; i < k; i++) {
    let best = -1, bestPct = A > 0 ? M / A : 0;
    left.forEach((x, j) => { const p = A + x[at] > 0 ? (M + x[m]) / (A + x[at]) : 0; if (p > bestPct + 1e-12) { bestPct = p; best = j; } });
    if (best < 0) break;
    const x = left.splice(best, 1)[0]!;
    out.push(x); M += x[m]; A += x[at];
  }
  return out;
}

/** A side with pickups added to its games left (same share left: the luck on the part left does not change). */
export const withAdds = (s: SideProgress, adds: WeeklyTotals[]): SideProgress =>
  adds.length === 0 ? s : { ...s, remaining: adds.reduce(plusTotals, s.remaining) };

/**
 * True when the side behind cannot catch up even with OUT_OF_REACH_SD standard deviations of the simulation's luck on the games
 * left (its own luck up, the leader's down). `scale`: the luck scale the simulation uses (lineup size and period length).
 */
export function outOfReach(c: Category, behind: SideProgress, ahead: SideProgress, scale: number, lowerWins = c === "TO"): boolean {
  const key = KEY[c], z = OUT_OF_REACH_SD;
  const rel = (s: SideProgress) => (s.share > 0 ? scale / Math.sqrt(s.share) : 0);
  if (key === "fg" || key === "ft") {
    const m = key === "fg" ? "fgm" : "ftm", at = key === "fg" ? "fga" : "fta", sd = key === "fg" ? WEEKLY_LUCK_PCT.fg : WEEKLY_LUCK_PCT.ft;
    const bound = (s: SideProgress, up: boolean) => {
      const a = s.banked[at] + s.remaining[at];
      if (a <= 0) return 0;
      const rp = s.remaining[at] > 0 ? s.remaining[m] / s.remaining[at] : 0;
      const p = Math.min(1, Math.max(0, rp + (up ? 1 : -1) * z * sd * rel(s)));
      return (s.banked[m] + p * s.remaining[at]) / a;
    };
    return bound(behind, true) < bound(ahead, false);
  }
  // Each counting category's luck has a standard deviation of WEEKLY_LUCK (correlated draws keep unit variance).
  const luck = WEEKLY_LUCK[key as keyof typeof WEEKLY_LUCK];
  const bound = (s: SideProgress, up: boolean) => s.banked[key as keyof WeeklyTotals] + s.remaining[key as keyof WeeklyTotals] * Math.max(0, 1 + (up ? 1 : -1) * z * luck * rel(s));
  // Turnovers: the side behind has more, so it needs its total low and the leader's high.
  return lowerWins ? bound(behind, false) > bound(ahead, true) : bound(behind, true) < bound(ahead, false);
}

export interface ClassifyInput {
  categories: Category[];
  /** Your chance to win each category now (0 to 1). */
  chance: Record<string, number>;
  me: SideProgress; opponent: SideProgress;
  /** Free agents' expected totals over their games left. */
  pool: WeeklyTotals[];
  /** Pickups the side behind may make (the adds left). 0: none. */
  adds: number;
  /** Share of the period's lineup games already played: the smaller of the two sides'. */
  sharePlayed: number;
  /** The simulation's luck scale. */
  scale: number;
  /** Your chance to win each category with both sides as given (same simulated weeks as `chance`). */
  simulate: (me: SideProgress, opponent: SideProgress) => Record<string, number>;
}

/**
 * How a category list's stats are read for the test (issue #54): the live gap, the best pickups for one stat, a side with
 * pickups added, and the out-of-reach bound. `S`: one side's progress; `T`: a free agent's expected totals over his games left.
 * `untestable`: a category the test cannot rank free agents for; it stays in play (never guessed decided or swing).
 */
export interface StatusOps<S, T> {
  gap: (c: string, me: S, opponent: S) => number;
  bestAdds: (c: string, side: S, pool: T[], k: number) => T[];
  withAdds: (s: S, adds: T[]) => S;
  outOfReach: (c: string, behind: S, ahead: S, scale: number) => boolean;
  untestable?: (c: string) => boolean;
  /** Issue #273: each side's expected final value of a category, and its attempts for a percentage category. */
  projected?: (c: string, me: S, opponent: S) => { projected: { you: number; opponent: number }; attempts?: { you: number; opponent: number } } | undefined;
}
export interface ClassifyWith<S, T> {
  categories: string[];
  chance: Record<string, number>;
  me: S; opponent: S;
  pool: T[];
  adds: number;
  sharePlayed: number;
  scale: number;
  simulate: (me: S, opponent: S) => Record<string, number>;
}

/** The standard nine (matchup.ts totals). */
const NINE_OPS: StatusOps<SideProgress, WeeklyTotals> = {
  gap: (c, me, opp) => liveGap(c as Category, me.banked, opp.banked),
  bestAdds: (c, side, pool, k) => bestAdds(c as Category, side, pool, k),
  withAdds,
  outOfReach: (c, behind, ahead, scale) => outOfReach(c as Category, behind, ahead, scale),
  projected: (c, me, opp) => {
    const k = KEY[c as Category];
    if (k === undefined) return undefined;
    if (k === "fg" || k === "ft") {
      const at = k === "fg" ? "fga" : "fta";
      return {
        projected: { you: r1(expectedFinal(c as Category, me) * 100), opponent: r1(expectedFinal(c as Category, opp) * 100) },
        attempts: { you: r1(me.banked[at] + me.remaining[at]), opponent: r1(opp.banked[at] + opp.remaining[at]) },
      };
    }
    return { projected: { you: r1(expectedFinal(c as Category, me)), opponent: r1(expectedFinal(c as Category, opp)) } };
  },
};
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Decided / in play / swing for each category (see the file comment). */
export function classifyCategories(o: ClassifyInput): CategoryStatus[] {
  return classifyWith(o as ClassifyWith<SideProgress, WeeklyTotals>, NINE_OPS);
}

/** The same test for any category list, given how its stats are read (issue #54). */
export function classifyWith<S, T>(o: ClassifyWith<S, T>, ops: StatusOps<S, T>): CategoryStatus[] {
  return o.categories.map((c): CategoryStatus => {
    const p = o.chance[c] ?? 0;
    const gap = ops.gap(c, o.me, o.opponent);
    if (ops.untestable?.(c)) { const pj = ops.projected?.(c, o.me, o.opponent); return { category: c as Category, win_pct: Math.round(p * 100), gap, status: "in_play", ...(pj ? { projected: pj.projected, ...(pj.attempts ? { attempts: pj.attempts } : {}) } : {}) }; }
    const behindIsMe = p < 0.5;
    // The side behind makes its best pickups for this stat.
    const behind = behindIsMe ? o.me : o.opponent, ahead = behindIsMe ? o.opponent : o.me;
    const adds = ops.bestAdds(c, behind, o.pool, o.adds);
    let reach: number | undefined;
    if (adds.length > 0) {
      const moved = ops.withAdds(behind, adds);
      reach = o.simulate(behindIsMe ? moved : o.me, behindIsMe ? o.opponent : moved)[c] ?? p;
    }
    const proj = ops.projected?.(c, o.me, o.opponent);
    const base = { category: c as Category, win_pct: Math.round(p * 100), ...(reach !== undefined ? { reach_pct: Math.round(reach * 100) } : {}), gap, ...(proj ? { projected: proj.projected, ...(proj.attempts ? { attempts: proj.attempts } : {}) } : {}) };
    // Behind's chance after the best move, from its own side.
    const behindChance = behindIsMe ? (reach ?? p) : 1 - (reach ?? p);
    if (ops.outOfReach(c, ops.withAdds(behind, adds), ahead, o.scale)) return { ...base, status: "decided", decided_for: behindIsMe ? "opponent" : "you", reason: "out_of_reach" };
    if (o.sharePlayed >= DECIDED_MIN_SHARE_PLAYED && behindChance < DECIDED_CUTOFF)
      return { ...base, status: "decided", decided_for: behindIsMe ? "opponent" : "you", reason: "reach_test" };
    // Swing: close, and your best pickups move it by SWING_MOVE_POINTS or more.
    if (p >= SWING_LOW && p <= SWING_HIGH) {
      const mine = behindIsMe ? adds : ops.bestAdds(c, o.me, o.pool, o.adds);
      const mineReach = behindIsMe ? reach : mine.length > 0 ? (o.simulate(ops.withAdds(o.me, mine), o.opponent)[c] ?? p) : undefined;
      if (mineReach !== undefined && (mineReach - p) * 100 >= SWING_MOVE_POINTS) return { ...base, status: "swing" };
    }
    return { ...base, status: "in_play" };
  });
}

/** Category names in a list, e.g. for the card line of decided categories. */
export const decidedOf = (s: CategoryStatus[]) => s.filter((x) => x.status === "decided");
export const liveOf = (s: CategoryStatus[]) => s.filter((x) => x.status !== "decided").map((x) => x.category);

/**
 * What a pickup can actually move (issue #47): his expected totals over `games` in each category given (FG% / FT%: his
 * percentage, with his attempts as FGA / FTA). One decimal.
 */
export function expectedOver(a: import("./types").SeasonAverages, games: number, cats: string[]): Record<string, number> {
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const out: Record<string, number> = {};
  for (const c of cats) {
    const k = KEY[c as Category];
    if (k === undefined) { Object.assign(out, expectedOverAny(a, games, c)); continue; }
    if (k === "fg") { const fga = a.fga * games, fgm = (a.fgm ?? a.fga * a.fg_pct) * games; out["FG%"] = r1(fga > 0 ? (fgm / fga) * 100 : 0); out.FGA = r1(fga); }
    else if (k === "ft") { const fta = a.fta * games, ftm = (a.ftm ?? a.fta * a.ft_pct) * games; out["FT%"] = r1(fta > 0 ? (ftm / fta) * 100 : 0); out.FTA = r1(fta); }
    else out[c] = r1(({ pts: a.pts, reb: a.reb, ast: a.ast, stl: a.stl, blk: a.blk, fg3m: a.fg3m, tov: a.turnovers } as const)[k as "pts" | "reb" | "ast" | "stl" | "blk" | "fg3m" | "tov"] * games);
  }
  return out;
}

// ---- what the cards show (issue #47) ------------------------------------------------------------------------------------

/** A decided category as a card lists it once: the gap now and who has it. */
export interface DecidedLine { category: string; gap: number; decided_for: "you" | "opponent" }
export const decidedLines = (s?: CategoryStatus[]): DecidedLine[] =>
  (s ?? []).filter((x) => x.status === "decided").map((x) => ({ category: x.category, gap: x.gap, decided_for: x.decided_for! }));
/** The live gap in each category still in play or swing, in the card's order. */
export const liveGaps = (s?: CategoryStatus[]) => (s ?? []).flatMap((x) => (x.status === "decided" ? [] : [{ category: x.category, gap: x.gap, status: x.status }]));

/**
 * The categories a pick moves most (issue #47): the largest change first, then up to `max - 1` more of 1 point or more; decided
 * categories left out (no pickup changes them, so their per-point change means nothing for the decision).
 */
export function pickCategories(d: Record<string, number> | undefined, order: string[], skip: string[] = [], max = 3, second = 1): { name: string; delta_points: number }[] {
  if (!d) return [];
  const list = order.filter((k) => k in d && !skip.includes(k) && d[k] !== 0).map((k) => ({ name: k, delta_points: d[k]! }));
  list.sort((a, b) => Math.abs(b.delta_points) - Math.abs(a.delta_points));
  return list.slice(0, max).filter((c, i) => i === 0 || Math.abs(c.delta_points) >= second);
}

/** "AST down 9", "FG% up 2.1 pts", "TO down 3" (fewer turnovers is ahead), from the live gap. */
export function gapText(category: string, gap: number): string {
  const pct = category.endsWith("%");
  // Fewer is ahead for turnovers and fouls (custom lists, issue #54).
  const ahead = category === "TO" || category === "PF" ? gap < 0 : gap > 0;
  const n = Math.abs(gap);
  if (n === 0) return `${category} level`;
  // A/T is a ratio: two decimals.
  return `${category} ${ahead ? "up" : "down"} ${pct ? `${n.toFixed(1)} pts` : Number.isInteger(n) ? n : n.toFixed(category === "A/T" ? 2 : 1)}`;
}

// ---- custom category lists (issue #54) ----------------------------------------------------------------------------------

/**
 * One side in a custom-list matchup: base totals banked, the expected base totals over the games left (with each game's
 * double- and triple-double chance), and the share of its lineup games left.
 */
export interface AnyStatusSide { banked: BaseTotals; remaining: AnyTotals; share: number }

const isPctCode = (c: string) => c.endsWith("%");
const valueOn = (c: string, banked: BaseTotals, rem: BaseTotals) => {
  const a = categoryParts(c, banked), b = categoryParts(c, rem);
  return a.den === undefined ? a.num + b.num : a.den + b.den! > 0 ? (a.num + b.num) / (a.den + b.den!) : 0;
};

/**
 * How the test reads a custom category list. Every stat uses the rule measured for the standard nine that is closest to it
 * (docs/category-status.md, "Custom category lists"):
 * - a counting stat where more wins (OREB, DREB, FGM, 3PA, MIN, DD, TD, ...): the counting rule, best pickups by expected total;
 * - a ratio (3P%, A/T, and FG% / FT%): the FG% / FT% rule, best pickups by how much they raise the side's final ratio;
 * - a stat where fewer wins (TO, PF): the TO rule, no pickup (a pickup only adds to it), the current chance.
 * Out of reach: four standard deviations of the simulation's own luck on each base stat of the category, every one pushed the
 * same way (looser than the nine-category bound, so fewer categories are called out of reach). Double- and triple-doubles: the
 * side behind cannot reach even if every game left is one.
 * `untested`: categories whose base stats the data has for no free agent; they stay in play.
 */
export function anyStatusOps(untested: Set<string> = new Set()): StatusOps<AnyStatusSide, AnyTotals> {
  return {
    gap: (c, me, opp) => {
      const x = categoryValue(c, me.banked), y = categoryValue(c, opp.banked);
      if (isPctCode(c)) return Math.round((x - y) * 1000) / 10;
      if (ratioKeys(c)) return Math.round((x - y) * 100) / 100;
      return Math.round((x - y) * 10) / 10;
    },
    bestAdds: (c, side, pool, k) => {
      if (k <= 0 || pool.length === 0 || isLowerCategory(c)) return [];
      if (!ratioKeys(c)) return [...pool].sort((a, b) => categoryValue(c, b.t) - categoryValue(c, a.t)).slice(0, k).filter((x) => categoryValue(c, x.t) > 0);
      const a0 = categoryParts(c, side.banked), r0 = categoryParts(c, side.remaining.t);
      let M = a0.num + r0.num, A = a0.den! + r0.den!;
      const left = pool.slice(), out: AnyTotals[] = [];
      for (let i = 0; i < k; i++) {
        let best = -1, bestV = A > 0 ? M / A : 0;
        left.forEach((x, j) => { const q = categoryParts(c, x.t); const v = A + q.den! > 0 ? (M + q.num) / (A + q.den!) : 0; if (v > bestV + 1e-12) { bestV = v; best = j; } });
        if (best < 0) break;
        const x = left.splice(best, 1)[0]!, q = categoryParts(c, x.t);
        out.push(x); M += q.num; A += q.den!;
      }
      return out;
    },
    withAdds: (s, adds) => (adds.length === 0 ? s : { ...s, remaining: adds.reduce(plusAny, s.remaining) }),
    outOfReach: (c, behind, ahead, scale) => {
      const z = OUT_OF_REACH_SD, lower = isLowerCategory(c);
      const rel = (s: AnyStatusSide) => (s.share > 0 ? scale / Math.sqrt(s.share) : 0);
      if (c === "DD" || c === "TD") {
        const k = c === "DD" ? "dd" : "td";
        const games = (s: AnyStatusSide) => (k === "dd" ? s.remaining.ddGames : s.remaining.tdGames).filter((p) => p > 0).length;
        return behind.banked[k] + games(behind) < ahead.banked[k];
      }
      // Each base stat moved by z of its own luck, `up` for the side that needs more.
      const moved = (s: AnyStatusSide, up: boolean, keys: BaseKey[]): BaseTotals => {
        const t = { ...s.remaining.t };
        for (const key of keys) {
          const sh = (BASE_LUCK_SHARE as Record<string, number>)[key];
          if (sh !== undefined) t[key] = t[key] * Math.max(0, 1 + (up ? 1 : -1) * z * sh * rel(s));
        }
        return t;
      };
      const rk = ratioKeys(c);
      if (rk) {
        // A ratio is highest with its numerator up and its denominator down.
        const bound = (s: AnyStatusSide, up: boolean) => {
          const t = { ...moved(s, up, [rk.num]) }, d = moved(s, !up, [rk.den]);
          t[rk.den] = d[rk.den];
          return valueOn(c, s.banked, t);
        };
        return bound(behind, true) < bound(ahead, false);
      }
      const keys = neededStats([c]);
      const bound = (s: AnyStatusSide, up: boolean) => valueOn(c, s.banked, moved(s, up, keys));
      return lower ? bound(behind, false) > bound(ahead, true) : bound(behind, true) < bound(ahead, false);
    },
    untestable: (c) => untested.has(c),
    projected: (c, me, opp) => {
      // DD / TD: the expected count of games left that end as one is not a plain total here; left out.
      if (c === "DD" || c === "TD") return undefined;
      const v = (s: AnyStatusSide) => valueOn(c, s.banked, s.remaining.t);
      const round = (x: number) => (isPctCode(c) ? r1(x * 100) : ratioKeys(c) ? Math.round(x * 100) / 100 : r1(x));
      const out = { projected: { you: round(v(me)), opponent: round(v(opp)) } };
      if (!isPctCode(c)) return out;
      const att = (s: AnyStatusSide) => { const a = categoryParts(c, s.banked), b = categoryParts(c, s.remaining.t); return r1((a.den ?? 0) + (b.den ?? 0)); };
      return { ...out, attempts: { you: att(me), opponent: att(opp) } };
    },
  };
}

/** expectedOver for a code outside the standard nine: a ratio as its value (a percentage: with its attempts), else the total. */
function expectedOverAny(a: import("./types").SeasonAverages, games: number, c: string): Record<string, number> {
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const b = baseOf(a, []);
  const p = categoryParts(c, b);
  if (p.den === undefined) return { [c]: r1(p.num * games) };
  const v = p.den > 0 ? p.num / p.den : 0;
  if (!isPctCode(c)) return { [c]: Math.round(v * 100) / 100 };
  const rk = ratioKeys(c)!;
  const attempts = ({ fga: "FGA", fta: "FTA", fg3a: "3PA" } as Record<string, string>)[rk.den] ?? rk.den;
  return { [c]: r1(v * 100), [attempts]: r1(p.den * games) };
}
