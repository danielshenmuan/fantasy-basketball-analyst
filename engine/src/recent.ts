import type { SnapshotPlayer } from "./snapshot";
import { seasonLabel, startYear, CURRENT_MIN_GAMES } from "./history";
import type { Confidence, Estimate, SeasonAverages, SeasonLine } from "./types";

/**
 * Player values from current form (issues #223 and #224, ADR 0004 as amended). A player's per-game estimate is a plain
 * weighted average of his per-game stats from up to six sources:
 *     estimate = sum_k w_k x stat_k / sum_k w_k,  over the sources k that have at least WINDOW_MIN_GAMES games.
 * A source with too few games, or none (a rookie, a missed season), is dropped and the rest rescaled. The sources overlap on
 * purpose (the last 7 days are inside the last 14, 30 and the season), which gives the recency curve: a game in the last 7
 * days counts 3.5 times over, one 8-14 days ago 3. There is no minutes step: minutes per game is averaged the same way, and
 * a role change already shows in the per-game numbers. Pickups and trades use the same estimate.
 *
 * Back-test (docs/recent-form.md, 2023-24 to 2025-26): about +2% (pickup) and +10% (rest of season) z-sum error against the
 * old minutes x per-minute model with a 3-game minimum, +1.5% / +5.5% with 5.
 */
export type Horizon = "pickup" | "rest_of_season";
export type WindowKey = "last7" | "last15" | "last30";
export const WINDOW_KEYS: readonly WindowKey[] = ["last7", "last15", "last30"];
type Part = WindowKey | "season";

/**
 * Weight of each source (Daniel, Dec 18). `last15` stands in for the 14-day window until the data file has one (DATA-96).
 * `last_season` is last season, or, when he missed it (#96), the most recent full season; `two_seasons_ago` is the season before that one.
 */
export const VALUE_WEIGHTS = { last7: 0.5, last15: 1, last30: 1, season: 1, last_season: 1, two_seasons_ago: 0.5 } as const;
/** A source with fewer games than this is left out (the rest rescaled). Daniel chose 3; the back-test prefers 5 to 7. */
export const WINDOW_MIN_GAMES = 3;
/** Season-to-date games after which his minutes change is compared with this season, not last season (role-change flag), and confidence is high. */
export const PAST_SEASON = { untilGames: 30 } as const;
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
}
export type FormEstimate = Estimate & { basis?: PlayerBasis };

/**
 * Per-minute stats; dd_rate / td_rate scale with minutes, capped at 1. fg_pct / ft_pct are not blended as rates: they are
 * the blended made / blended attempted (issue #59), from the parts that have made shots (every current file).
 */
const COUNTING = ["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta", "fgm", "ftm", "oreb", "dreb", "pf", "fg3a", "dd_rate", "td_rate"] as const;
const REQUIRED = new Set(["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta"]);
const PCT = [["fg_pct", "fgm", "fga"], ["ft_pct", "ftm", "fta"]] as const;

interface Piece { part: Part | "past" | "past2"; g: number; mpg: number; avg: SeasonAverages; w: number }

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

/**
 * One player's per-game estimate: the weighted average of his per-game stats over VALUE_WEIGHTS' sources. `recent` is the
 * snapshot's top-level `recent` (null: the file has no splits, so only the seasons are used and `basis` says so).
 * `horizon` is accepted for callers but no longer changes the estimate.
 */
export function estimateForm(p: Pick<SnapshotPlayer, "seasons"> & { recent?: Partial<Record<WindowKey, RecentWindow>> },
  o: { reference: string; current: string; horizon: Horizon; recent: SnapshotRecent | null; /** Games of the season so far (seasonGamesOf); issue #60. */ seasonGames?: number }): FormEstimate {
  const cur = p.seasons.find((s) => s.season === o.current && s.gp > 0);
  const gS = cur?.gp ?? 0;
  const pieces: Piece[] = [];
  const games: PlayerBasis["games"] = { season: gS };

  // Last season: last season, or (issue #96) when he missed it (fewer than FULL_SEASON_MIN_GP games) the most recent season up
  // to two back that has them; with no game this season and no full season, the most recent with any game. Two seasons ago is
  // the season just before that one.
  const ref = startYear(o.reference);
  const line = (b: number) => p.seasons.find((s) => s.season === seasonLabel(ref - b) && s.gp > 0 && s.mpg > 0);
  const lastIdx = [0, 1, 2].find((b) => (line(b)?.gp ?? 0) >= FULL_SEASON_MIN_GP)
    ?? (gS === 0 ? [0, 1, 2].find((b) => line(b)) : line(0) ? 0 : undefined);
  const past = lastIdx === undefined ? undefined : line(lastIdx);
  const past2 = lastIdx === undefined ? undefined : line(lastIdx + 1);
  const missed = !!past && past.season !== o.reference && (p.seasons.find((s) => s.season === o.reference)?.gp ?? 0) < FULL_SEASON_MIN_GP;

  if (o.recent) {
    for (const k of WINDOW_KEYS) {
      if (!o.recent.windows[k]) continue;
      const w = p.recent?.[k];
      games[k] = validWindow(w) ? w.gp : 0;
      // Issue #96: back from a missed season, a window of one or two ramp-up games is not a trend.
      if (missed && validWindow(w) && w.gp < RETURN_WINDOW_MIN_GAMES) continue;
      if (validWindow(w) && gS > 0 && w.gp >= WINDOW_MIN_GAMES) pieces.push({ part: k, g: w.gp, mpg: w.mpg, avg: w.averages, w: VALUE_WEIGHTS[k] });
    }
  }
  if (cur && cur.mpg > 0 && gS >= WINDOW_MIN_GAMES) pieces.push({ part: "season", g: gS, mpg: cur.mpg, avg: cur.averages, w: VALUE_WEIGHTS.season });
  if (past) { games.last_season = past.gp; if (past.gp >= WINDOW_MIN_GAMES) pieces.push({ part: "past", g: past.gp, mpg: past.mpg, avg: past.averages, w: VALUE_WEIGHTS.last_season }); }
  if (past2 && past2.gp >= WINDOW_MIN_GAMES) pieces.push({ part: "past2", g: past2.gp, mpg: past2.mpg, avg: past2.averages, w: VALUE_WEIGHTS.two_seasons_ago });
  // Every source is under the minimum (a player with one or two games and no history): his own season to date, as the only data.
  if (pieces.length === 0 && cur && cur.mpg > 0 && gS >= CURRENT_MIN_GAMES) pieces.push({ part: "season", g: gS, mpg: cur.mpg, avg: cur.averages, w: VALUE_WEIGHTS.season });
  if (pieces.length === 0 || (!past && gS < CURRENT_MIN_GAMES)) {
    return { averages: null, confidence: "none", effectiveGames: 0, seasonsUsed: [] };
  }

  const wsum = (f: (x: Piece) => number, keep: (x: Piece) => boolean = () => true) => pieces.reduce((t, x) => (keep(x) ? t + x.w * f(x) : t), 0);
  const at = (x: Piece, f: string) => (x.avg as unknown as Record<string, number | undefined>)[f];
  const minutes = wsum((x) => x.mpg) / wsum(() => 1);
  const out: Record<string, number> = {};
  for (const f of COUNTING) {
    const has = (x: Piece) => typeof at(x, f) === "number";
    const den = wsum(() => 1, has);
    if (den <= 0) { if (REQUIRED.has(f)) out[f] = 0; continue; }
    const v = wsum((x) => at(x, f)!, has) / den;
    out[f] = f === "dd_rate" || f === "td_rate" ? Math.min(1, v) : v;
  }
  for (const [f, made, att] of PCT) {
    const hasMade = (x: Piece) => typeof at(x, made) === "number" && Number.isFinite(at(x, made)!);
    if (pieces.some(hasMade)) {
      const den = wsum((x) => x.avg[att], hasMade);
      out[f] = den > 0 ? wsum((x) => at(x, made)!, hasMade) / den : 0;
      continue;
    }
    // Older files without made shots: the written percentages, weighted by attempts.
    const hasPct = (x: Piece) => Number.isFinite(x.avg[f]);
    const den = wsum((x) => x.avg[att], hasPct);
    out[f] = den > 0 ? wsum((x) => x.avg[f] * x.avg[att], hasPct) / den : 0;
  }
  out.min = minutes;
  const averages = out as unknown as SeasonAverages;

  const effectiveGames = pieces.filter((x) => x.part === "season" || x.part === "past" || x.part === "past2").reduce((t, x) => t + x.g, 0);
  const few = !!past && gS < LOW_CONFIDENCE_GAMES && (o.seasonGames ?? 0) >= LOW_CONFIDENCE_GAMES;
  const confidence: Confidence = gS >= PAST_SEASON.untilGames ? "high" : gS >= 15 || (gS > 0 && past && !few) ? "medium" : "low";
  const parts = [
    ...WINDOW_KEYS.filter((k) => pieces.some((x) => x.part === k)),
    ...(pieces.some((x) => x.part === "season") ? ["season"] : []),
    ...(pieces.some((x) => x.part === "past") ? [past!.season] : []),
    ...(pieces.some((x) => x.part === "past2") ? [past2!.season] : []),
  ];
  const basis: PlayerBasis = { basis: parts.join("+"), games, mpg: r1(minutes), confidence };
  if (few) { basis.few_games = true; if (cur) basis.season_mpg = r1(cur.mpg); }
  if (missed && past) basis.missed_season = { season: o.reference, from: past.season };
  // Issue #103: the flag reads only the windows the estimate reads, so a left-out ramp-up window is not reported as a role.
  const leftOut = new Set(missed ? WINDOW_KEYS.filter((k) => validWindow(p.recent?.[k]) && p.recent![k]!.gp < RETURN_WINDOW_MIN_GAMES) : []);
  const rc = roleChange(p, cur, past ?? p.seasons.find((s) => s.season === o.reference && s.gp > 0), o.recent, leftOut);
  if (rc) basis.role_change = rc;
  const seasonsUsed = [...(gS > 0 ? [o.current] : []), ...(past ? [past.season] : []), ...(past2 && pieces.some((x) => x.part === "past2") ? [past2.season] : [])];
  const noCompleted = !p.seasons.some((s) => s.season !== o.current && s.gp > 0);
  return { averages, confidence, effectiveGames, seasonsUsed, ...(gS > 0 && noCompleted ? { currentSeasonOnly: true } : {}), basis };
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

/** One line for the assumptions: what players are valued on, for this data file. */
export function formNote(_horizon: Horizon, recent: SnapshotRecent | null): string {
  const V = VALUE_WEIGHTS;
  const seasons = `this season ${V.season}, last season ${V.last_season}, two seasons ago ${V.two_seasons_ago}`;
  const rule = `A source with fewer than ${WINDOW_MIN_GAMES} games is left out and the rest rescaled. Each player's \`basis\` lists the parts used and the games in each.`;
  const head = "Players are valued on a plain weighted average of their per-game stats:";
  if (!recent) {
    return `${head} this data file has no last-7/15/30-day splits, so only the seasons are used (${seasons}). ${rule}`;
  }
  return `${head} last 7 days ${V.last7}, last 15 days ${V.last15}, last 30 days ${V.last30}, ${seasons}. ${rule} Recent games through ${recent.through}.`;
}
