import type { SnapshotPlayer } from "./snapshot";
import { seasonLabel, startYear, CURRENT_MIN_GAMES } from "./history";
import type { Confidence, Estimate, SeasonAverages, SeasonLine } from "./types";

/**
 * Player values (ANA-223 / ANA-224, owner's decision Dec 18, ADR 0008, superseding ADR 0004): one weighted average of per-game
 * stats over six sources, the same for every horizon:
 *     last 7 days 0.5, last 14 days 1, last 30 days 1, this season 1, last season 1, two seasons ago 0.5
 *     per-game estimate = sum_k w_k x per-game_k / sum_k w_k, over the sources with at least VALUE_MIN_GAMES games.
 * A missing source (no last season, a rookie, an empty or thin window) is left out and the rest rescale to 100%. The windows
 * overlap (the last 7 days are inside the last 14, the last 30 and the season), which is the recency curve: a game in the last 7
 * days counts in four sources. FG% and FT% are the weighted made over the weighted attempted. Minutes are the same weighted
 * average and only describe the player (`basis.mpg`); they no longer drive the value (the minutes x per-minute two-step is gone).
 */
export type Horizon = "pickup" | "rest_of_season";
/** DATA-96: newer files add a 14-day window (the value average's); last15 stays for the role-change flag and older files. */
export type WindowKey = "last7" | "last14" | "last15" | "last30";
export const WINDOW_KEYS: readonly WindowKey[] = ["last7", "last14", "last15", "last30"];

/** One source of the value average (ANA-224). "last14" reads the file's 14-day window, or its 15-day one in an older file. */
export type ValueSource = "last7" | "last14" | "last30" | "season" | "last_season" | "two_seasons_ago";
export const VALUE_WEIGHTS: Record<ValueSource, number> = { last7: 0.5, last14: 1, last30: 1, season: 1, last_season: 1, two_seasons_ago: 0.5 };
/** A source with fewer games than this is left out (owner's decision Dec 18; back-test in ANA-224). */
export const VALUE_MIN_GAMES = 3;
/**
 * `untilGames`: this season's games before the role-change flag compares with the season to date instead of last season, and
 * before confidence is "high". `gamesCap`: a past season's games counted in `effectiveGames`.
 */
export const PAST_SEASON = { gamesCap: 40, untilGames: 30 } as const;
/** Issue #212: last season's players with at least this many games make the rookie prior (the average player). */
export const FULL_SEASON_MIN_GP = 20;
/** A minutes change this large holds into the next week at least two times in three, in every comparison (measured). */
export const ROLE_CHANGE_MPG = 10;
/** Issue #62: games this season outside the window needed to compare the window with them alone. */
export const ROLE_CHANGE_EARLIER_MIN_GAMES = 5;
/**
 * Games needed in a window for the flag. Season to date against last season: 2 (issue #60, measured: with 2 to 4 games a change of
 * 10+ MPG held into the next week 80% of the time, 91 player-weeks; with 1 game 54%, 24, so one game is never flagged).
 */
export const ROLE_CHANGE_MIN_GAMES: Record<WindowKey | "season", number> = { last7: 2, last14: 99, last15: 4, last30: 99, season: 2 };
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
  games: { last7?: number; last14?: number; last15?: number; last30?: number; season: number; last_season?: number; two_seasons_ago?: number };
  /** Projected minutes per game. */
  mpg: number;
  /** Issue #96: last season had too few games to count (fewer than VALUE_MIN_GAMES); `from` is the earlier season used. */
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

/** Stats averaged per game. fg_pct / ft_pct are not averaged: they are the weighted made / weighted attempted (issue #59). */
const COUNTING = ["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta", "fgm", "ftm", "oreb", "dreb", "pf", "fg3a", "dd_rate", "td_rate"] as const;
const REQUIRED = new Set(["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fga", "fta"]);
const PCT = [["fg_pct", "fgm", "fga"], ["ft_pct", "ftm", "fta"]] as const;

interface Piece { source: ValueSource; label: string; g: number; mpg: number; avg: SeasonAverages; w: number }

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

/** The weighted average of per-game stats over `pieces` (the formula at the top of this file), per stat over the pieces that have it. */
function blendPieces(pieces: Piece[]): Record<string, number | undefined> {
  const get = (x: Piece, f: string) => (x.avg as unknown as Record<string, number | undefined>)[f];
  const has = (f: string) => (x: Piece) => typeof get(x, f) === "number" && Number.isFinite(get(x, f));
  const avgOf = (f: string, keep: (x: Piece) => boolean) => {
    const den = pieces.reduce((t, x) => (keep(x) ? t + x.w : t), 0);
    return den > 0 ? pieces.reduce((t, x) => (keep(x) ? t + x.w * get(x, f)! : t), 0) / den : undefined;
  };
  const out: Record<string, number | undefined> = {};
  for (const f of COUNTING) {
    const v = avgOf(f, has(f));
    if (v === undefined) { if (REQUIRED.has(f)) out[f] = 0; continue; }
    out[f] = f === "dd_rate" || f === "td_rate" ? Math.min(1, v) : v;
  }
  for (const [f, made, att] of PCT) {
    const hasMade = (x: Piece) => has(made)(x) && has(att)(x);
    if (pieces.some(hasMade)) {
      const den = pieces.reduce((t, x) => (hasMade(x) ? t + x.w * get(x, att)! : t), 0);
      out[f] = den > 0 ? pieces.reduce((t, x) => (hasMade(x) ? t + x.w * get(x, made)! : t), 0) / den : 0;
      continue;
    }
    // Older files without made shots: the written percentages, weighted by attempts.
    const hasPct = (x: Piece) => has(f)(x) && has(att)(x);
    const den = pieces.reduce((t, x) => (hasPct(x) ? t + x.w * get(x, att)! : t), 0);
    out[f] = den > 0 ? pieces.reduce((t, x) => (hasPct(x) ? t + x.w * get(x, f)! * get(x, att)! : t), 0) / den : 0;
  }
  out.min = pieces.reduce((t, x) => t + x.w * x.mpg, 0) / pieces.reduce((t, x) => t + x.w, 0);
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
 * One player's per-game estimate (ANA-223 / ANA-224): the weighted average of the sources at the top of this file. `horizon`
 * no longer changes the weights (one set for pickups and the rest of the season); it is kept for the callers and the wording.
 * `recent` is the snapshot's top-level `recent` (null: the file has no splits, so the windows are left out and `basis` says so).
 */
export function estimateForm(p: Pick<SnapshotPlayer, "seasons"> & { recent?: Partial<Record<WindowKey, RecentWindow>> },
  o: { reference: string; current: string; horizon: Horizon; recent: SnapshotRecent | null; /** Games of the season so far (seasonGamesOf); issue #60. */ seasonGames?: number; /** Issue #212. */ rookie?: RookieRule }): FormEstimate {
  const cur = p.seasons.find((s) => s.season === o.current && s.gp > 0);
  const gS = cur?.gp ?? 0;
  const games: PlayerBasis["games"] = { season: gS };
  const ref = startYear(o.reference);
  const line = (back: number) => p.seasons.find((s) => s.season === seasonLabel(ref - back) && s.gp > 0 && s.mpg > 0);
  let last = line(0), older = line(1);

  // Issue #212: a rookie (no completed season at all) counts as last season's average player for the first two fantasy weeks,
  // then as his "last season" source.
  const rookie = !p.seasons.some((s) => s.season !== o.current && s.gp > 0) ? o.rookie : undefined;
  if (rookie && rookie.averageUntil && rookie.asOf <= rookie.averageUntil) {
    const basis: PlayerBasis = { basis: "average_player", games, mpg: r1(rookie.mpg), confidence: "low", rookie: { counted_as: "average", until: rookie.averageUntil } };
    return { averages: { ...rookie.prior }, confidence: "low", effectiveGames: 0, seasonsUsed: [], basis };
  }
  if (rookie) last = { season: AVERAGE_PLAYER, gp: PAST_SEASON.gamesCap, mpg: rookie.mpg, averages: rookie.prior };

  const all: Piece[] = [];
  if (o.recent && gS > 0) {
    const fourteen: WindowKey = o.recent.windows.last14 ? "last14" : "last15";
    for (const [source, k] of [["last7", "last7"], ["last14", fourteen], ["last30", "last30"]] as const) {
      if (!o.recent.windows[k]) continue;
      const w = p.recent?.[k];
      games[k] = validWindow(w) ? w.gp : 0;
      if (validWindow(w)) all.push({ source, label: k, g: w.gp, mpg: w.mpg, avg: w.averages, w: VALUE_WEIGHTS[source] });
    }
  }
  if (cur && cur.mpg > 0) all.push({ source: "season", label: "season", g: gS, mpg: cur.mpg, avg: cur.averages, w: VALUE_WEIGHTS.season });
  if (last) { all.push({ source: "last_season", label: last.season, g: last.gp, mpg: last.mpg, avg: last.averages, w: VALUE_WEIGHTS.last_season }); if (!rookie) games.last_season = last.gp; }
  if (older && !rookie) { all.push({ source: "two_seasons_ago", label: older.season, g: older.gp, mpg: older.mpg, avg: older.averages, w: VALUE_WEIGHTS.two_seasons_ago }); games.two_seasons_ago = older.gp; }

  // A source with fewer than VALUE_MIN_GAMES games is left out. When none has that many, the ones he has stand in (low confidence).
  const enough = all.filter((x) => x.g >= VALUE_MIN_GAMES);
  const pieces = enough.length ? enough : all;
  if (pieces.length === 0 || (!enough.length && !last && gS < CURRENT_MIN_GAMES)) {
    return { averages: null, confidence: "none", effectiveGames: 0, seasonsUsed: [] };
  }
  const out = blendPieces(pieces);
  const minutes = out.min!;
  const averages = out as unknown as SeasonAverages;
  const used = (src: ValueSource) => pieces.some((x) => x.source === src);
  const lastUsed = used("last_season"), olderUsed = used("two_seasons_ago");

  // Games behind the estimate: this season's, plus each past season's used (capped at PAST_SEASON.gamesCap) at its weight.
  const cap = (g: number) => Math.min(g, PAST_SEASON.gamesCap);
  const effectiveGames = (used("season") ? gS : 0)
    + (lastUsed ? cap(last!.gp) * VALUE_WEIGHTS.last_season : 0) + (olderUsed ? cap(older!.gp) * VALUE_WEIGHTS.two_seasons_ago : 0);
  const pastUsed = lastUsed || olderUsed;
  const few = pastUsed && gS < LOW_CONFIDENCE_GAMES && (o.seasonGames ?? 0) >= LOW_CONFIDENCE_GAMES;
  const confidence: Confidence = !enough.length ? "low"
    : gS >= PAST_SEASON.untilGames ? "high" : gS >= 15 || (gS > 0 && pastUsed && !few) ? "medium" : "low";
  const basis: PlayerBasis = { basis: pieces.map((x) => x.label).join("+"), games, mpg: r1(minutes), confidence };
  if (few) { basis.few_games = true; if (cur) basis.season_mpg = r1(cur.mpg); }
  // Issue #96: last season had too few games to count, so the season before it carries the past.
  if (!rookie && !lastUsed && olderUsed) basis.missed_season = { season: o.reference, from: older!.season };
  if (rookie && lastUsed) basis.rookie = { counted_as: "fading", ...(rookie.averageUntil ? { until: rookie.averageUntil } : {}) };
  // Issue #103: back from a missed season, the flag reads only the windows the value reads (a 1-2 game ramp-up is no role).
  const leftOut = new Set(basis.missed_season ? WINDOW_KEYS.filter((k) => validWindow(p.recent?.[k]) && p.recent![k]!.gp < VALUE_MIN_GAMES) : []);
  const rc = roleChange(p, cur, rookie ? undefined : last ?? older, o.recent, leftOut);
  if (rc) basis.role_change = rc;
  const curUsed = pieces.some((x) => x.source === "season" || x.source === "last7" || x.source === "last14" || x.source === "last30");
  const seasonsUsed = [...(curUsed ? [o.current] : []),
    ...(lastUsed ? [last!.season] : []), ...(olderUsed ? [older!.season] : [])];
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
  const head = horizon === "pickup"
    ? "Players are valued on current form for the next week:"
    : "Players are valued on current form for the rest of the season:";
  const W = VALUE_WEIGHTS;
  const seasons = `this season ${W.season}, last season ${W.last_season}, two seasons ago ${W.two_seasons_ago}`;
  const rule = `a weighted average of per-game stats, any source with fewer than ${VALUE_MIN_GAMES} games left out and the rest rescaled; FG% and FT% are weighted made over weighted attempted.`;
  if (!recent) return `${head} ${seasons}, ${rule} This data file has no last-7/14/30-day splits, so the recent windows are left out.`;
  const fourteen = recent.windows.last14 ? "last 14 days" : "last 15 days (this file has no 14-day window)";
  return `${head} last 7 days ${W.last7}, ${fourteen} ${W.last14}, last 30 days ${W.last30}, ${seasons}, ${rule} Recent games through ${recent.through}. Each player's \`basis\` lists the sources used and the games in each.`;
}
