import type { SnapshotPlayer } from "./snapshot";
import { seasonLabel, startYear, CURRENT_MIN_GAMES } from "./history";
import type { Confidence, Estimate, SeasonAverages, SeasonLine } from "./types";

/**
 * Player values from current form (issue #45, ADR 0004). Every number below was measured on 2025-26 with
 * scripts/recency-backtest.ts (docs/recent-form.md): per-game production in the next week for pickups, over the rest of the
 * season for trades.
 *
 * Minutes and per-minute rates are blended separately, each a games-weighted average over the windows:
 *     minutes = sum_k a_k x games_k x mpg_k / sum_k a_k x games_k
 *     rate    = sum_k b_k x games_k x stat_k / sum_k b_k x games_k x mpg_k,   per-game estimate = rate x minutes.
 * The windows overlap (last 7 days are inside last 15 and the season), so a game in the last 7 days counts with
 * a_last7 + a_last15 + a_season. Weighting by games is the shrinkage: one or two games in a window move the estimate little.
 * A role change shows first in minutes, so minutes lean on the last days and rates on the season.
 */
export type Horizon = "pickup" | "rest_of_season";
export type WindowKey = "last7" | "last15" | "last30";
export const WINDOW_KEYS: readonly WindowKey[] = ["last7", "last15", "last30"];
type Part = WindowKey | "season";

export const FORM_WEIGHTS: Record<Horizon, { minutes: Record<Part, number>; rates: Record<Part, number> }> = {
  /** Waiver and streaming candidates, and every player in this week's matchup and daily decisions. */
  pickup: { minutes: { last7: 8, last15: 8, last30: 0, season: 1 }, rates: { last7: 0.25, last15: 0, last30: 0, season: 1 } },
  /** Trades, team check and outlook: the rest of the season. */
  rest_of_season: { minutes: { last7: 2, last15: 2, last30: 2, season: 1 }, rates: { last7: 0, last15: 0, last30: 0, season: 1 } },
};
/**
 * Last season: read only while this season has fewer than `untilGames` games (owner's rule: no past season once there is
 * enough this-season data); with no game this season it is the whole estimate (its games capped at `gamesCap`). In between
 * it is the prior of the per-stat fade (issue #211, below). Never an average of several seasons.
 */
export const PAST_SEASON = { gamesCap: 40, untilGames: 30 } as const;
/**
 * Issue #211 (owner's decision Dec 18, back-tested on game logs 2023-24..2025-26, first 30 team games): early in the season each
 * stat is a fixed fade from last season's per game to this season's, w = min(1, games this season / full), so this season counts
 * fully after `full` games. Volume stats (and minutes) 15, steals, blocks and threes 25.
 */
export const FADE_FULL_GAMES = { volume: 15, slow: 25 } as const;
const SLOW_STATS = new Set(["stl", "blk", "fg3m", "fg3a"]);
/** Issue #211: FG% and FT% shrink toward last season by this season's attempts, w = A / (A + k). */
export const PCT_SHRINK_ATTEMPTS = { fg_pct: 250, ft_pct: 75 } as const;
/** This season's weight for one stat after `g` games (issue #211). */
export const fadeWeight = (stat: string, g: number) => Math.min(1, g / (SLOW_STATS.has(stat) ? FADE_FULL_GAMES.slow : FADE_FULL_GAMES.volume));
/**
 * Issue #96: a season with fewer games than this is not a real season of data (he missed it): the prior is the most recent
 * season, up to two back, with at least this many games, at the weight last season would get.
 */
export const FULL_SEASON_MIN_GP = 20;
/**
 * Issue #96: a player returning from a missed season. His recent windows hold his first games back (a minutes ramp-up), so a
 * window with fewer games than this is left out and the earlier season carries the estimate.
 */
export const RETURN_WINDOW_MIN_GAMES = 3;
/** A minutes change this large holds into the next week at least two times in three, in every comparison (measured). */
export const ROLE_CHANGE_MPG = 10;
/** Issue #62: games this season outside the window needed to compare the window with them alone. */
export const ROLE_CHANGE_EARLIER_MIN_GAMES = 5;
/**
 * Games needed in a window for the flag. Season to date against last season: 2 (issue #60, measured: with 2 to 4 games a change of
 * 10+ MPG held into the next week 80% of the time, 91 player-weeks; with 1 game 54%, 24, so one game is never flagged).
 */
export const ROLE_CHANGE_MIN_GAMES: Record<WindowKey | "season", number> = { last7: 2, last15: 4, last30: 99, season: 2 };
/**
 * Issue #60: once teams have played this many games, a player with fewer this season is valued mostly on last season (one game
 * weighs 1 against up to 20 for last season): his confidence is "low", `basis.few_games` is set and trades flag him
 * (`lowConfidenceNote`). Before that (the season's first games) every player is in the same position and nothing changes.
 */
export const LOW_CONFIDENCE_GAMES = 5;

/** Games the season in progress has had so far: the most games any player in the file has played in it. */
export function seasonGamesOf(players: { seasons: SeasonLine[] }[], current: string): number {
  let m = 0;
  for (const p of players) for (const s of p.seasons) if (s.season === current && s.gp > m) m = s.gp;
  return m;
}

export interface RecentWindow { gp: number; mpg: number; averages: SeasonAverages }
/** Top-level `recent` of the snapshot: which windows the file has and the dates they cover. */
export interface SnapshotRecent {
  season: string;
  /** Last game date counted. */
  through: string;
  windows: Partial<Record<WindowKey, { days: number; from: string }>>;
}
export interface RoleChange {
  from_mpg: number; to_mpg: number;
  /** Where the new minutes come from: a recent window, or the season to date (against last season, early in the season). */
  window: WindowKey | "season";
  /** What they are compared with. "earlier": this season's games before the window (issue #62, no last season). */
  vs: "season" | "last_season" | "earlier";
}
export interface PlayerBasis {
  /** The parts the estimate rests on, e.g. "last7+last15+season" or "season+2025-26". */
  basis: string;
  /** Games in each part. Windows are absent when the data file has no recent splits. */
  games: { last7?: number; last15?: number; last30?: number; season: number; last_season?: number };
  /** Projected minutes per game. */
  mpg: number;
  /** Issue #96: last season had fewer than FULL_SEASON_MIN_GP games; the prior is `from` (an earlier season). */
  missed_season?: { season: string; from: string };
  confidence: Confidence;
  role_change?: RoleChange;
  /**
   * Issue #60: the season is under way (LOW_CONFIDENCE_GAMES team games) and he has fewer games than that, so his value rests
   * mostly on last season. `season_mpg`: his minutes per game this season (when he has played).
   */
  few_games?: true;
  season_mpg?: number;
  /** Issue #212: a rookie. "average": counted as last season's average player until `until`; "fading": his games fading in. */
  rookie?: { counted_as: "average" | "fading"; until?: string };
}
export type FormEstimate = Estimate & { basis?: PlayerBasis };

/**
 * Per-minute stats; dd_rate / td_rate scale with minutes, capped at 1. fg_pct / ft_pct are not blended as rates: they are
 * the blended made / blended attempted (issue #59), from the parts that have made shots (every current file).
 */
const COUNTING = ["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta", "fgm", "ftm", "oreb", "dreb", "pf", "fg3a", "dd_rate", "td_rate"] as const;
const REQUIRED = new Set(["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta"]);
const PCT = [["fg_pct", "fgm", "fga"], ["ft_pct", "ftm", "fta"]] as const;

interface Piece { part: Part | "past"; g: number; mpg: number; avg: SeasonAverages; wMin: number; wRate: number }

const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The splits this file has for `current`, or null: an older file without them, splits for another season, or a malformed
 * `recent` block (then the file is read as an older one rather than trusted).
 */
export function splitsFor(recent: SnapshotRecent | undefined, current: string): SnapshotRecent | null {
  if (!recent || typeof recent !== "object" || recent.season !== current || typeof recent.windows !== "object" || !recent.windows) return null;
  const windows: SnapshotRecent["windows"] = {};
  for (const k of WINDOW_KEYS) {
    const w = recent.windows[k];
    if (w && Number.isFinite(w.days) && w.days > 0) windows[k] = w;
  }
  return Object.keys(windows).length ? { ...recent, windows } : null;
}

/** A player's window as the estimate may use it: games, sane minutes and the standard averages present. */
export function validWindow(w: RecentWindow | undefined): w is RecentWindow {
  return !!w && Number.isInteger(w.gp) && w.gp > 0 && Number.isFinite(w.mpg) && w.mpg > 0 && w.mpg <= 60 && !!w.averages
    && [...REQUIRED].every((f) => Number.isFinite((w.averages as unknown as Record<string, number>)[f]));
}

/** Minutes, per-minute rates and made / attempted shots blended over `pieces` (the formula at the top of this file). */
function blendPieces(pieces: Piece[]): Record<string, number | undefined> {
  const sum = (f: (x: Piece) => number, w: (x: Piece) => number, keep: (x: Piece) => boolean = () => true) =>
    pieces.reduce((t, x) => (keep(x) ? t + w(x) * x.g * f(x) : t), 0);
  const minutes = sum((x) => x.mpg, (x) => x.wMin) / sum(() => 1, (x) => x.wMin);
  const out: Record<string, number | undefined> = {};
  for (const f of COUNTING) {
    const has = (x: Piece) => typeof (x.avg as unknown as Record<string, number | undefined>)[f] === "number";
    const minDen = sum((x) => x.mpg, (x) => x.wRate, has);
    if (minDen <= 0) { if (REQUIRED.has(f)) out[f] = 0; continue; }
    const rate = sum((x) => (x.avg as unknown as Record<string, number>)[f]!, (x) => x.wRate, has) / minDen;
    out[f] = f === "dd_rate" || f === "td_rate" ? Math.min(1, rate * minutes) : rate * minutes;
  }
  for (const [f, made, att] of PCT) {
    const num = (x: Piece) => (x.avg as unknown as Record<string, number | undefined>)[made];
    const hasMade = (x: Piece) => typeof num(x) === "number" && Number.isFinite(num(x));
    if (pieces.some((x) => hasMade(x) && x.wRate > 0)) {
      const den = sum((x) => x.avg[att], (x) => x.wRate, hasMade);
      out[f] = den > 0 ? sum((x) => num(x)!, (x) => x.wRate, hasMade) / den : 0;
      continue;
    }
    // Older files without made shots: the written percentages, weighted by attempts.
    const hasPct = (x: Piece) => Number.isFinite(x.avg[f]);
    const den = sum((x) => x.avg[att], (x) => x.wRate, hasPct);
    out[f] = den > 0 ? sum((x) => x.avg[f] * x.avg[att], (x) => x.wRate, hasPct) / den : 0;
  }
  out.min = minutes;
  return out;
}

/**
 * Issue #212 (owner's decision Dec 18): a rookie (no completed NBA season) counts as last season's average player for the
 * first 2 fantasy weeks of the season, then his own games fade in on the issue #211 schedule with that average as the prior.
 * `prior`: the mean per-game line of last season's players with FULL_SEASON_MIN_GP games or more (made / attempted shots from
 * the mean made and mean attempted). `averageUntil`: the last day of fantasy week 2 (week 1 holds the league's first day);
 * absent when the league's start date is not known, and then only the fade applies.
 */
/** Issue #212: the label of the average-player prior in `basis.basis` and `seasonsUsed`. */
export const AVERAGE_PLAYER = "average player";
export interface RookieRule { prior: SeasonAverages; mpg: number; players: number; averageUntil?: string; asOf: string }
const ROOKIE_PRIORS = new WeakMap<object, Map<string, { prior: SeasonAverages; mpg: number; players: number } | null>>();
const ymdPlus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** The last day of fantasy week 2: the Sunday after the Monday-to-Sunday week that holds `seasonStart`. */
export function rookieAverageUntil(seasonStart: string): string {
  const dow = new Date(`${seasonStart}T00:00:00Z`).getUTCDay();
  return ymdPlus(ymdPlus(seasonStart, -((dow + 6) % 7)), 13);
}
export function rookieRuleFor(players: Pick<SnapshotPlayer, "seasons">[], reference: string, asOf: string, seasonStart?: string): RookieRule | undefined {
  let byRef = ROOKIE_PRIORS.get(players);
  if (!byRef) ROOKIE_PRIORS.set(players, (byRef = new Map()));
  if (!byRef.has(reference)) {
    const lines = players.map((p) => p.seasons.find((s) => s.season === reference && s.gp >= FULL_SEASON_MIN_GP && s.mpg > 0)).filter((s): s is SeasonLine => !!s);
    if (!lines.length) byRef.set(reference, null);
    else {
      const mean = (f: (s: SeasonLine) => number | undefined) => { const xs = lines.map(f).filter((x): x is number => typeof x === "number" && Number.isFinite(x)); return xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : undefined; };
      const prior: Record<string, number> = {};
      for (const f of COUNTING) { const m = mean((s) => (s.averages as unknown as Record<string, number | undefined>)[f]); if (m !== undefined) prior[f] = m; }
      for (const [f, made, att] of PCT) {
        const pm = prior[made], pa = prior[att];
        prior[f] = pm !== undefined && pa ? pm / pa : (mean((s) => s.averages[f]) ?? 0);
      }
      const mpg = mean((s) => s.mpg)!;
      prior.min = mpg;
      byRef.set(reference, { prior: prior as unknown as SeasonAverages, mpg, players: lines.length });
    }
  }
  const base = byRef.get(reference);
  return base ? { ...base, asOf, ...(seasonStart ? { averageUntil: rookieAverageUntil(seasonStart) } : {}) } : undefined;
}

/**
 * One player's per-game estimate for a horizon, from his season to date, his recent windows (when the file has them) and,
 * while this season is short, last season. `recent` is the snapshot's top-level `recent` (null: the file has no splits,
 * so the season to date stands in for them and `basis` says so).
 */
export function estimateForm(p: Pick<SnapshotPlayer, "seasons"> & { recent?: Partial<Record<WindowKey, RecentWindow>> },
  o: { reference: string; current: string; horizon: Horizon; recent: SnapshotRecent | null; /** Games of the season so far (seasonGamesOf); issue #60. */ seasonGames?: number; /** Issue #212. */ rookie?: RookieRule }): FormEstimate {
  const W = FORM_WEIGHTS[o.horizon];
  const cur = p.seasons.find((s) => s.season === o.current && s.gp > 0);
  const gS = cur?.gp ?? 0;
  const pieces: Piece[] = [];
  const games: PlayerBasis["games"] = { season: gS };

  // Last season: only while this season is short. One season only, never an average: last season, or (issue #96) when he
  // missed it (fewer than FULL_SEASON_MIN_GP games) the most recent season up to two back that has them; else the most
  // recent season with any game when he has none this season, or last season's few games.
  const ref = startYear(o.reference);
  let past: SeasonLine | undefined;
  if (gS < PAST_SEASON.untilGames) {
    const line = (b: number) => p.seasons.find((s) => s.season === seasonLabel(ref - b) && s.gp > 0 && s.mpg > 0);
    past = [0, 1, 2].map(line).find((s) => s && s.gp >= FULL_SEASON_MIN_GP)
      ?? (gS === 0 ? [0, 1, 2].map(line).find((s) => s) : line(0));
  }
  // Issue #212: a rookie (no completed season at all) gets last season's average player as his "last season".
  const rookie = !past && o.rookie && !p.seasons.some((s) => s.season !== o.current && s.gp > 0) ? o.rookie : undefined;
  if (rookie && rookie.averageUntil && rookie.asOf <= rookie.averageUntil) {
    const basis: PlayerBasis = { basis: "average_player", games, mpg: r1(rookie.mpg), confidence: "low", rookie: { counted_as: "average", until: rookie.averageUntil } };
    return { averages: { ...rookie.prior }, confidence: "low", effectiveGames: 0, seasonsUsed: [], basis };
  }
  if (rookie && gS < PAST_SEASON.untilGames) past = { season: AVERAGE_PLAYER, gp: PAST_SEASON.gamesCap, mpg: rookie.mpg, averages: rookie.prior };
  const missed = !!past && !rookie && past.season !== o.reference && (p.seasons.find((s) => s.season === o.reference)?.gp ?? 0) < FULL_SEASON_MIN_GP;

  if (o.recent) {
    for (const k of WINDOW_KEYS) {
      if (!o.recent.windows[k]) continue;
      const w = p.recent?.[k];
      games[k] = validWindow(w) ? w.gp : 0;
      // Issue #96: back from a missed season, a window of one or two ramp-up games is not a trend.
      if (missed && validWindow(w) && w.gp < RETURN_WINDOW_MIN_GAMES) continue;
      if (validWindow(w) && gS > 0) pieces.push({ part: k, g: w.gp, mpg: w.mpg, avg: w.averages, wMin: W.minutes[k], wRate: W.rates[k] });
    }
  }
  if (cur && cur.mpg > 0) pieces.push({ part: "season", g: gS, mpg: cur.mpg, avg: cur.averages, wMin: W.minutes.season, wRate: W.rates.season });
  if (past) {
    // With games this season it is the prior of the per-stat fade below (issue #211), not a weighted piece of the blend.
    pieces.push({ part: "past", g: Math.min(past.gp, PAST_SEASON.gamesCap), mpg: past.mpg, avg: past.averages, wMin: 1, wRate: 1 });
    if (!rookie) games.last_season = past.gp;
  }
  if (pieces.length === 0 || (!past && gS < CURRENT_MIN_GAMES)) {
    return { averages: null, confidence: "none", effectiveGames: 0, seasonsUsed: [] };
  }

  // Issue #211: this season (its windows and season to date) is blended on its own; last season is then faded out per stat.
  const own = pieces.filter((x) => x.part !== "past");
  const thisPieces = gS > 0 && own.length ? own : pieces;
  const out = blendPieces(thisPieces);
  const pastPiece = gS > 0 && own.length ? pieces.find((x) => x.part === "past") : undefined;
  if (pastPiece) {
    const prior = blendPieces([pastPiece]);
    for (const f of [...COUNTING, "min"] as const) {
      if (out[f] === undefined || prior[f] === undefined) continue;
      const w = fadeWeight(f, gS);
      out[f] = w * out[f]! + (1 - w) * prior[f]!;
    }
    for (const [f, made, att] of PCT) {
      if (out[f] === undefined || prior[f] === undefined) continue;
      const attempts = cur!.averages[att] * gS;
      const w = attempts / (attempts + PCT_SHRINK_ATTEMPTS[f]);
      out[f] = w * out[f]! + (1 - w) * prior[f]!;
      if (out[made] !== undefined) out[made] = out[att]! * out[f]!; // made stays attempts x rate
    }
  }
  const minutes = out.min!;
  const averages = out as unknown as SeasonAverages;

  // Last season's games still counting: all of them (capped) with no game this season, then the volume fade's share (issue #211).
  const effectiveGames = gS + (past ? Math.min(past.gp, PAST_SEASON.gamesCap) * (gS > 0 ? 1 - fadeWeight("pts", gS) : 1) : 0);
  const few = !!past && gS < LOW_CONFIDENCE_GAMES && (o.seasonGames ?? 0) >= LOW_CONFIDENCE_GAMES;
  const confidence: Confidence = gS >= PAST_SEASON.untilGames ? "high" : gS >= 15 || (gS > 0 && past && !few) ? "medium" : "low";
  const parts = [
    ...WINDOW_KEYS.filter((k) => pieces.some((x) => x.part === k && (x.wMin > 0 || x.wRate > 0))),
    ...(gS > 0 ? ["season"] : []),
    ...(past ? [past.season] : []),
  ];
  const basis: PlayerBasis = { basis: parts.join("+"), games, mpg: r1(minutes), confidence };
  if (few) { basis.few_games = true; if (cur) basis.season_mpg = r1(cur.mpg); }
  if (missed && past) basis.missed_season = { season: o.reference, from: past.season };
  // Issue #103: the flag reads only the windows the estimate reads, so a left-out ramp-up window is not reported as a role.
  const leftOut = new Set(missed ? WINDOW_KEYS.filter((k) => validWindow(p.recent?.[k]) && p.recent![k]!.gp < RETURN_WINDOW_MIN_GAMES) : []);
  if (rookie && past) basis.rookie = { counted_as: "fading", ...(rookie.averageUntil ? { until: rookie.averageUntil } : {}) };
  const rc = roleChange(p, cur, rookie ? undefined : past ?? p.seasons.find((s) => s.season === o.reference && s.gp > 0), o.recent, leftOut);
  if (rc) basis.role_change = rc;
  const seasonsUsed = [...(gS > 0 ? [o.current] : []), ...(past ? [past.season] : [])];
  const noCompleted = !p.seasons.some((s) => s.season !== o.current && s.gp > 0);
  return { averages, confidence, effectiveGames, seasonsUsed, ...(gS > 0 && noCompleted && !rookie ? { currentSeasonOnly: true } : {}), basis };
}

/**
 * Minutes change flag. Once the season has PAST_SEASON.untilGames games: the last 7 / 15 days against the season to date.
 * Before that: the last 7 / 15 days and the season to date against last season. The most recent window that moved by
 * ROLE_CHANGE_MPG or more (with enough games in it) is reported. `leftOut` (issue #103): windows the estimate leaves out
 * (a return from a missed season's ramp-up games), never reported.
 */
export function roleChange(p: { recent?: Partial<Record<WindowKey, RecentWindow>> }, cur: SeasonLine | undefined, last: SeasonLine | undefined, recent: SnapshotRecent | null, leftOut: ReadonlySet<WindowKey> = new Set()): RoleChange | undefined {
  const gS = cur?.gp ?? 0;
  const young = gS < PAST_SEASON.untilGames;
  const windows: { window: WindowKey; gp: number; mpg: number }[] = [];
  if (recent && gS > 0) for (const k of ["last7", "last15"] as const) { const w = p.recent?.[k]; if (validWindow(w) && recent.windows[k] && !leftOut.has(k)) windows.push({ window: k, gp: w.gp, mpg: w.mpg }); }
  // Issue #62: no last season (a rookie): the recent windows against this season, the window's own games left out when
  // enough are left (ROLE_CHANGE_EARLIER_MIN_GAMES), else against the whole season to date.
  if (young && !(last && last.mpg > 0)) {
    if (!cur || !(cur.mpg > 0)) return undefined;
    for (const c of windows) {
      if (c.gp < ROLE_CHANGE_MIN_GAMES[c.window] || c.gp > gS) continue;
      const rest = gS - c.gp;
      const earlier = rest >= ROLE_CHANGE_EARLIER_MIN_GAMES ? (cur.mpg * gS - c.mpg * c.gp) / rest : undefined;
      const from = earlier !== undefined && earlier > 0 ? earlier : cur.mpg;
      if (Math.abs(c.mpg - from) >= ROLE_CHANGE_MPG) return { from_mpg: r1(from), to_mpg: r1(c.mpg), window: c.window, vs: earlier !== undefined && earlier > 0 ? "earlier" : "season" };
    }
    return undefined;
  }
  const from = young ? last?.mpg : cur?.mpg;
  if (!from || !(from > 0)) return undefined;
  const cands: { window: WindowKey | "season"; gp: number; mpg: number }[] = [...windows];
  if (young && cur) cands.push({ window: "season", gp: cur.gp, mpg: cur.mpg });
  for (const c of cands) {
    if (c.gp < ROLE_CHANGE_MIN_GAMES[c.window]) continue;
    if (Math.abs(c.mpg - from) >= ROLE_CHANGE_MPG) return { from_mpg: r1(from), to_mpg: r1(c.mpg), window: c.window, vs: young ? "last_season" : "season" };
  }
  return undefined;
}

/**
 * Issue #60: why a player's value is uncertain, for a trade: "1 game this season (13 min, projected 27.7): value is mostly last
 * season's". Undefined unless `few_games`. The projection is named when it is ROLE_CHANGE_MPG or more away from his minutes this
 * season: the role may have changed (with 2+ games `role_change` says so), but there are too few games to value it.
 */
export function lowConfidenceNote(b: PlayerBasis | undefined): string | undefined {
  if (!b?.few_games) return undefined;
  const g = b.games.season;
  if (g === 0 || b.season_mpg === undefined) return "no game this season: value is last season's";
  const far = Math.abs(b.mpg - b.season_mpg) >= ROLE_CHANGE_MPG ? `, projected ${b.mpg}` : "";
  return `${g} game${g === 1 ? "" : "s"} this season (${b.season_mpg} min${g === 1 ? "" : " a game"}${far}): value is mostly last season's`;
}

/**
 * Issue #96: "Missed 2025-26: valued from 2024-25 and 5 games this season." Undefined unless `missed_season`.
 */
export function missedSeasonNote(b: PlayerBasis | undefined): string | undefined {
  if (!b?.missed_season) return undefined;
  const g = b.games.season;
  const now = g > 0 ? ` and ${g} game${g === 1 ? "" : "s"} this season` : "";
  return `Missed ${b.missed_season.season}: valued from ${b.missed_season.from}${now}.`;
}

/** One line for the assumptions: what players are valued on, for this horizon and this data file. */
export function formNote(horizon: Horizon, recent: SnapshotRecent | null): string {
  const W = FORM_WEIGHTS[horizon];
  const list = (w: Record<Part, number>) => (["last7", "last15", "last30", "season"] as Part[]).filter((k) => w[k] > 0).map((k) => `${k} ${w[k]}`).join(", ");
  const head = horizon === "pickup"
    ? "Players are valued on current form for the next week:"
    : "Players are valued on current form for the rest of the season:";
  const past = `last season fades out per stat as this season's games add up: this season counts fully after ${FADE_FULL_GAMES.volume} games (${FADE_FULL_GAMES.slow} for steals, blocks and threes); FG% and FT% lean on last season by this season's attempts (${PCT_SHRINK_ATTEMPTS.fg_pct} and ${PCT_SHRINK_ATTEMPTS.ft_pct}) until ${PAST_SEASON.untilGames} games; alone for a player with no game this season; never a multi-season average.`;
  if (!recent) {
    return `${head} this data file has no last-7/15/30-day splits, so each player is valued on his season to date instead of his recent games; ${past}`;
  }
  return `${head} minutes per game from ${list(W.minutes)} (weights per game), per-minute production from ${list(W.rates)}; ${past} Recent games through ${recent.through}. Each player's \`basis\` lists the parts used and the games in each.`;
}
