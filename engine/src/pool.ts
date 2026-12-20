import { categoryCode } from "./anycat";
import { nameTokens, resolvePlayer } from "./snapshot";

/**
 * The free-agent pool (issue #48), built around the categories that decide the matchup rather than percent rostered. The skill
 * reads the host's free-agent list once per sort (each in-play or swing category's stat, last 7 or 15 days where the host has
 * those views, and percent rostered as a fallback) and sends the lists; this merges them into the candidates that are simulated.
 * It only chooses who is simulated: the ranking of moves is still the measured change in the win chance.
 *
 * - Each category list gives its top PER_CATEGORY players; a category the user named as a target gives PER_TARGET, two per round.
 * - The percent-rostered list gives its top FALLBACK.
 * - Merged round by round (rank 1 of every list, then rank 2, ...), de-duplicated, players tagged Out and the user's exclusions
 *   dropped, players with no game left in the period dropped (when the games are known), capped at POOL_CAP. Within a round,
 *   more games first (for streaming: games on the days the user has an open lineup slot), so the cap keeps the ones who can play.
 * - Issue #214 (Daniel's decision, Dec 18): waivers read every list over several windows (last 7 days, last 30 days, season) and
 *   pass `value`, each player's blended value (recent.ts: last 7 days, 14, 30, this season, last season, two seasons ago, the
 *   same weights as everywhere). Then the merged players are ordered by that value, not by one window's list rank, so a single
 *   hot week does not decide who enters the pool and steady players are not missed.
 */
export const PER_CATEGORY = 15, PER_TARGET = 20, FALLBACK = 5, POOL_CAP = 60;
/**
 * Issue #246 (live, Dec 20): reading every category over three windows took 24 to 27 Yahoo lists and doubled the read time, so
 * the 30-day and season windows are read with Yahoo's rank list alone. A rank list that is the only list of its window stands in
 * for the whole window, so it gives all of its players (Yahoo sends 25), not the fallback share.
 */
export const WINDOW_RANK = 25;
/**
 * Issue #187: the cap when every candidate is screened on a short run first (`waiver.screen_to`). Live check (Dec 18, 6 leagues):
 * the cap of 60 cut 15 to 23 players per league, and in 5 of the 6 one of them ranked among the top 8 moves (as high as #3) once
 * the cap was 100. Screening them cost about 1 to 2 seconds; no league's pool reached 100 (largest 83).
 */
export const SCREENED_POOL_CAP = 100;

export interface PoolCandidate { name: string; positions?: string | string[]; injury?: string; return_date?: string }
export interface CandidateList {
  /** What the host's list was sorted by: a category ("AST", "3-pointers made") or "pct_rostered". */
  by: string;
  /** The stat view the sort used, when the host has a choice: "last7", "last15", "last30" or "season". */
  window?: "last7" | "last15" | "last30" | "season";
  players: PoolCandidate[];
  /**
   * Issue #173: players the user asked about by name (at most FALLBACK). They always enter the pool, before every list, and the
   * cap never cuts them.
   */
  asked?: boolean;
}
/** How the pool was built (issue #48): in the JSON output only, never in the answer unless the user asks. */
export interface PoolInfo {
  /** Each list read, as "AST (last 7 days)". */
  sorts: string[];
  /** Names read across all lists, and distinct names among them. */
  read: number;
  unique: number;
  /** Categories the user named as targets (their codes). */
  targets?: string[];
  dropped: { tagged_out: number; /** Issue #215: tagged Doubtful, never suggested. */ doubtful: number; excluded: number; no_games_left: number; over_cap: number };
  /** Issue #215: the Doubtful players left out, by name. */
  doubtful?: string[];
  /** Issue #253: the players left out because the schedule shows no game for them in the days an add can play, by name. */
  no_games?: string[];
  /** Candidates sent to the simulation. */
  simulated: number;
  /** Issue #214: the windows the lists were read over, in order, and how the merged pool was ordered. */
  windows?: string[];
  /** Issue #246: the windows read with Yahoo's rank list alone (no category lists), in order. */
  rank_only_windows?: string[];
  ranked_by?: "blended_value" | "list_rank";
}

const OUT_TAGS = new Set(["OUT", "O", "INJ", "IL", "SUSP", "NA"]);
export const taggedOut = (injury?: string) => OUT_TAGS.has((injury ?? "").trim().toUpperCase());
/** Issue #215 (Daniel's decision): a player tagged Doubtful is never recommended (waiver add, streamer, trade target). */
export const taggedDoubtful = (injury?: string) => ["DOUBTFUL", "D"].includes((injury ?? "").trim().toUpperCase());
/** Issue #215: a player tagged Questionable (or a game-time decision) may be recommended only with the risk stated. */
export const taggedQuestionable = (injury?: string) => ["Q", "QUESTIONABLE", "GTD", "DTD", "DAY-TO-DAY"].includes((injury ?? "").trim().toUpperCase());
/** Issue #215: the risk line beside a recommended Questionable player. */
export const questionableRisk = (name: string, injury: string) =>
  `${name} is listed ${injury.trim().toUpperCase() === "Q" || injury.trim().toUpperCase() === "QUESTIONABLE" ? "Questionable" : `${injury.trim().toUpperCase()} (game-time decision)`} on the league page: he may miss games, and the numbers count him as playing.`;
/** Issue #215: the note listing the Doubtful players left out of the suggestions. */
export const doubtfulSkipNote = (names: string[]) =>
  `Not suggested because the league page lists ${names.length === 1 ? "him" : "them"} Doubtful: ${names.join(", ")}.`;
/** Issue #215: splits candidates into the ones that may be suggested and the Doubtful names left out. */
export function withoutDoubtful<C extends { name: string; injury?: string }>(list: C[]): { kept: C[]; doubtful: string[] } {
  const kept: C[] = [], doubtful: string[] = [];
  for (const c of list) if (taggedDoubtful(c.injury)) doubtful.push(c.name); else kept.push(c);
  return { kept, doubtful: [...new Set(doubtful)] };
}
export const nameKey = (n: string) => nameTokens(n).join(" ");
export const WINDOW_LABEL = { last7: "last 7 days", last15: "last 15 days", last30: "last 30 days", season: "season" } as const;
const WINDOW_ORDER = ["last7", "last15", "last30", "season"];
const isFallback = (by: string) => /^(pct|percent|%)[ _-]?(rostered|owned)?$|rostered|owned/i.test(by.trim());

/** Issue #214: one line for the assumptions on how the waiver pool was chosen. `rankOnly`: windows read with Yahoo's rank alone (#246). */
export function blendPoolNote(windows: string[], rankOnly: string[] = []): string {
  const label = (x: string) => WINDOW_LABEL[x as keyof typeof WINDOW_LABEL] ?? x;
  const join = (w: string[]) => (w.length <= 1 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`);
  const only = new Set(rankOnly);
  const full = windows.filter((x) => !only.has(x)).map(label), rank = windows.filter((x) => only.has(x)).map(label);
  const from = windows.length === 0 ? "the free-agent lists sent"
    : rank.length && full.length ? `the free-agent lists sorted over the ${join(full)}, plus Yahoo's rank list over the ${join(rank)}`
    : rank.length ? `Yahoo's rank list over the ${join(rank)}`
    : `the free-agent lists sorted over the ${join(full)}${full.length === 1 ? "" : " (one list per window)"}`;
  return `Candidates come from ${from}, merged and ordered by each player's blended value (last 7 days, last 14, last 30, this season, last season and two seasons ago, the same weights as every player value), so one hot week does not decide who is checked.`;
}

export function parseTargets(targets: unknown, codes: readonly string[]): string[] | undefined {
  if (targets === undefined || targets === null) return undefined;
  if (!Array.isArray(targets) || targets.some((x) => typeof x !== "string")) throw new Error('targets must be a list of category names, for example ["AST", "3PM"]');
  const bad = targets.filter((t) => !categoryCode(t) || !codes.includes(categoryCode(t)!));
  if (bad.length) throw new Error(`targets: ${bad.join(", ")} ${bad.length === 1 ? "is" : "are"} not one of this league's categories (${codes.join(" ")}).`);
  return [...new Set(targets.map((t) => categoryCode(t)!))];
}

/**
 * Merge the host's sorted free-agent lists into one pool. `games(c)`: the candidate's games that matter (games left in the
 * period, or on open-slot days when streaming); undefined when unknown (no drop, no preference). `exclude`: name keys.
 * `cap`: the most candidates kept (default POOL_CAP).
 */
export function buildPool(lists: CandidateList[], o: {
  targets?: string[]; exclude?: Set<string>; games?: (c: PoolCandidate) => number | undefined; cap?: number;
  /** Issue #214: each candidate's blended value (undefined when he is not in the data file). Given: the pool is ordered by it. */
  value?: (c: PoolCandidate) => number | undefined;
}): { candidates: PoolCandidate[]; info: PoolInfo } {
  if (!Array.isArray(lists) || lists.length === 0) throw new Error("candidate_lists must list at least one sorted free-agent list");
  const targets = new Set(o.targets ?? []);
  const kinds = lists.map((l) => {
    if (typeof l?.by !== "string" || !Array.isArray(l.players)) throw new Error('each candidate list needs "by" (what it is sorted by) and "players"');
    const code = isFallback(l.by) ? undefined : categoryCode(l.by);
    return { l, code, target: code !== undefined && targets.has(code), fallback: code === undefined };
  });
  // Issue #246: a window whose only list is Yahoo's rank list.
  const rankOnly = new Set<string>(kinds.filter((k) => k.l.window && !k.l.asked).map((k) => k.l.window!));
  for (const k of kinds) if (k.l.window && !k.l.asked && !(k.fallback && k.l.by === "yahoo_rank")) rankOnly.delete(k.l.window);
  // Only beside a window read by every sort: lists read over one window alone keep the old shares.
  if (rankOnly.size === new Set(kinds.filter((k) => k.l.window && !k.l.asked).map((k) => k.l.window)).size) rankOnly.clear();
  // Target lists first, then the other categories, then the fallback; each truncated to its share.
  const order = [...kinds.filter((k) => k.target), ...kinds.filter((k) => !k.target && !k.fallback), ...kinds.filter((k) => k.fallback)];
  const seen = new Map<string, { c: PoolCandidate; round: number; pos: number }>();
  let read = 0, pos = 0;
  order.forEach((k) => {
    const take = k.target ? PER_TARGET : k.fallback ? (k.l.by === "yahoo_rank" && k.l.window && rankOnly.has(k.l.window) ? WINDOW_RANK : FALLBACK) : PER_CATEGORY;
    k.l.players.slice(0, take).forEach((c, i) => {
      read++;
      const key = nameKey(c.name ?? "");
      if (!key) return;
      const round = k.l.asked ? -1 : k.target ? Math.floor(i / 2) : i;
      const had = seen.get(key);
      if (!had || round < had.round) seen.set(key, { c: had?.c ?? c, round, pos: had?.pos ?? pos++ });
    });
  });
  const dropped = { tagged_out: 0, doubtful: 0, excluded: 0, no_games_left: 0, over_cap: 0 };
  const doubtful: string[] = [], noGames: string[] = [];
  const kept: { c: PoolCandidate; round: number; pos: number; g: number; v?: number }[] = [];
  for (const x of seen.values()) {
    if (taggedOut(x.c.injury)) { dropped.tagged_out++; continue; }
    if (taggedDoubtful(x.c.injury)) { dropped.doubtful++; doubtful.push(x.c.name); continue; }
    if (o.exclude?.has(nameKey(x.c.name))) { dropped.excluded++; continue; }
    const g = o.games?.(x.c);
    if (g !== undefined && g <= 0) { dropped.no_games_left++; noGames.push(x.c.name); continue; }
    kept.push({ ...x, g: g ?? 0, v: o.value?.(x.c) });
  }
  if (o.value) {
    // Issue #214: asked-by-name first, then the blended value (players missing from the data file last), then the list order.
    const asked = (r: number) => (r < 0 ? 0 : 1);
    kept.sort((a, b) => asked(a.round) - asked(b.round) || (b.v ?? -Infinity) - (a.v ?? -Infinity) || a.round - b.round || b.g - a.g || a.pos - b.pos);
  } else kept.sort((a, b) => a.round - b.round || b.g - a.g || a.pos - b.pos);
  const cap = o.cap ?? POOL_CAP;
  dropped.over_cap = Math.max(0, kept.length - cap);
  const candidates = kept.slice(0, cap).map((x) => x.c);
  const sorts = order.map((k) => `${k.l.asked ? "asked by name" : k.fallback ? (k.l.by === "yahoo_rank" ? "Yahoo rank" : "percent rostered") : k.code ?? k.l.by}${k.l.window ? ` (${WINDOW_LABEL[k.l.window] ?? k.l.window})` : ""}`);
  const windows = WINDOW_ORDER.filter((w) => lists.some((l) => l.window === w));
  const rankOnlyWindows = windows.filter((w) => rankOnly.has(w));
  return { candidates, info: { sorts, read, unique: seen.size, ...(targets.size ? { targets: [...targets] } : {}), dropped, ...(doubtful.length ? { doubtful } : {}), ...(noGames.length ? { no_games: noGames } : {}), simulated: candidates.length,
    ...(windows.length ? { windows } : {}), ...(rankOnlyWindows.length ? { rank_only_windows: rankOnlyWindows } : {}), ranked_by: o.value ? "blended_value" : "list_rank" } };
}

// ---- what the user says about availability (issue #47) ----------------------------------------------------------------

/**
 * A player the user says is doubtful is counted at this share of his games (his expected totals and attempts scaled; his
 * percentages unchanged). The user's assumption, never a measurement, and the output says so.
 */
export const DOUBTFUL_SHARE = 0.5;
/**
 * Issue #215 (Daniel, Dec 18): a rostered player the league page lists Questionable counts at this share of his output in this
 * week's matchup, and one listed Doubtful at MATCHUP_DOUBTFUL_SHARE (not at all). Matchup only: every other tool counts both as normal.
 */
export const MATCHUP_QUESTIONABLE_SHARE = 0.5, MATCHUP_DOUBTFUL_SHARE = 0;

/** What the user said: players not playing (left out of every candidate list), and doubtful ones (counted at reduced games). */
export interface UserAvailability { exclude?: string[]; doubtful?: string[] }

export interface ResolvedAvailability { exclude: Set<number>; excludeKeys: Set<string>; doubtful: Set<number>; notes: string[] }

export function resolveAvailability(a: UserAvailability | undefined, players: import("./snapshot").SnapshotPlayer[]): ResolvedAvailability {
  const out: ResolvedAvailability = { exclude: new Set(), excludeKeys: new Set(), doubtful: new Set(), notes: [] };
  if (!a) return out;
  for (const [k, list] of [["exclude", a.exclude], ["doubtful", a.doubtful]] as const) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((x) => typeof x !== "string")) throw new Error(`availability.${k} must be a list of player names`);
    for (const n of list) {
      const hit = resolvePlayer(n, players);
      if (k === "exclude") out.excludeKeys.add(nameKey(n));
      if (hit.status !== "matched") { out.notes.push(`availability.${k}: "${n}" ${hit.status === "ambiguous" ? "could be more than one player" : "was not found"}${k === "exclude" ? "; left out by name only" : "; not applied"}.`); continue; }
      out[k].add(hit.player.id);
      if (k === "exclude") out.excludeKeys.add(nameKey(hit.player.name));
    }
  }
  if (a.exclude?.length) out.notes.push(`Left out of every pickup list because you said they are not playing: ${a.exclude.join(", ")}.`);
  if (a.doubtful?.length) out.notes.push(`Counted at ${Math.round(DOUBTFUL_SHARE * 100)}% of their games because you said they are doubtful (your assumption): ${a.doubtful.join(", ")}.`);
  return out;
}

/** A player counted at `k` of his games: counting stats, made and attempted shots scaled; percentages unchanged. */
/**
 * Issue #72 (agreed rule): an open roster spot is worth the average of the top 5 free agents with 1.33 times their games (the
 * extra games streaming that spot gets over holding one player).
 */
export const STREAM_SPOT = { players: 5, games: 1.33 } as const;

/**
 * The open-spot filler (issue #72): the average per-game line of the best `STREAM_SPOT.players` free agents by value, times
 * `games` (default `STREAM_SPOT.games`; 1 for a waiver open spot, issue #72). Shooting percentages are made / attempted over the five. It keeps `like`'s team (the schedule the old
 * replacement-level filler had); with no free agents it is `like` itself.
 */
export function streamingSpot<E extends { id: number; name: string; value: number; team?: string; averages: import("./types").SeasonAverages; base?: Record<string, number> }>(freeAgents: E[], like: E, games: number = STREAM_SPOT.games): E {
  const top = [...freeAgents].sort((a, b) => b.value - a.value).slice(0, STREAM_SPOT.players);
  if (top.length === 0) return like;
  const mean = (f: (e: E) => number) => top.reduce((s, e) => s + f(e), 0) / top.length;
  const averages: Record<string, number> = {};
  for (const k of Object.keys(top[0]!.averages)) if (top.every((e) => typeof (e.averages as unknown as Record<string, unknown>)[k] === "number")) averages[k] = mean((e) => (e.averages as unknown as Record<string, number>)[k]!);
  if (averages.fgm !== undefined && averages.fga! > 0) averages.fg_pct = averages.fgm / averages.fga!;
  if (averages.ftm !== undefined && averages.fta! > 0) averages.ft_pct = averages.ftm / averages.fta!;
  const base = top.every((e) => e.base) ? Object.fromEntries(Object.keys(top[0]!.base!).map((k) => [k, mean((e) => e.base![k] ?? 0)])) : undefined;
  const avg = { ...like, id: -1, name: "Open roster spot (streaming)", value: mean((e) => e.value), averages: averages as unknown as import("./types").SeasonAverages, ...(base ? { base } : {}) } as E;
  delete (avg as { avail?: unknown }).avail;
  return games === 1 ? avg : scaleEntry(avg, games);
}

/** Issue #72: free agents for the open-spot value when no candidates are given: the pool past what a league this size rosters, minus named rostered players. */
export function poolFreeAgents<E extends { id: number }>(pool: E[], rostered: number, named: Set<number>): E[] {
  return pool.slice(rostered).filter((e) => !named.has(e.id)).slice(0, STREAM_SPOT.players * 4);
}

export function scaleEntry<E extends { averages: import("./types").SeasonAverages; base?: Record<string, number> }>(e: E, k: number): E {
  const a = e.averages;
  const s = (x: number | undefined) => (x === undefined ? undefined : x * k);
  const averages = { ...a, pts: a.pts * k, reb: a.reb * k, ast: a.ast * k, stl: a.stl * k, blk: a.blk * k, fg3m: a.fg3m * k, turnovers: a.turnovers * k, fga: a.fga * k, fta: a.fta * k,
    ...(a.fgm !== undefined ? { fgm: s(a.fgm) } : {}), ...(a.ftm !== undefined ? { ftm: s(a.ftm) } : {}), ...(a.oreb !== undefined ? { oreb: s(a.oreb) } : {}),
    ...(a.dreb !== undefined ? { dreb: s(a.dreb) } : {}), ...(a.pf !== undefined ? { pf: s(a.pf) } : {}), ...(a.fg3a !== undefined ? { fg3a: s(a.fg3a) } : {}),
    ...(a.dd_rate !== undefined ? { dd_rate: s(a.dd_rate) } : {}), ...(a.td_rate !== undefined ? { td_rate: s(a.td_rate) } : {}), ...(a.min !== undefined ? { min: s(a.min) } : {}) };
  const base = e.base ? Object.fromEntries(Object.entries(e.base).map(([key, v]) => [key, v * k])) : undefined;
  return { ...e, averages, ...(base ? { base } : {}) };
}
