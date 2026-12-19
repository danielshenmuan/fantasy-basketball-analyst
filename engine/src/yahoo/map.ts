/**
 * Yahoo-linked mode: turns Yahoo Fantasy API responses (parsed by the vendored reader, `vendor/reader.ts`) into the shapes the
 * skills already send to analyze.mjs: `league`, `roster`, `league_rosters`, `matchup.so_far`, `candidate_lists`, `outlook`.
 * Pure functions, no I/O, so they are tested on recorded, anonymised responses.
 *
 * Rules (Yahoo API agreement, Daniel's Dec 12 decisions): nothing here stores anything; manager emails are already stripped by the
 * client; unknown status codes are questionable; outputs carry names, slots, status, ranks and % rostered, never a full-league
 * stat dump (the only stats are the two sides of the user's own matchup, and roto standings totals the roto analysis needs).
 */
import type { PlayerRef } from "../analyze";
import type { LeagueRosterInput } from "../leaguerank";
import type { MatchupPeriod } from "../period";
import { arr, isIlSlot, leagueKeyOf, type GameWeek, type YahooPlayer } from "./vendor/reader";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;
const str = (v: unknown): string => (v === undefined || v === null ? "" : String(v));
const num = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "" || v === "-") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
const content = (parsed: AnyObj): AnyObj => parsed?.fantasy_content ?? {};

// ── stat ids ────────────────────────────────────────────────────────────────

/**
 * Yahoo NBA stat ids and the engine's live-score key for each (`matchup.so_far`). Display-only made/attempted pairs arrive as
 * one "made/attempted" string ("373/795"): 9004003 FGM/A and 9007006 FTM/A were seen in league settings; 9010009 (3PTM/A) follows
 * the same pattern and is not verified.
 */
export const YAHOO_NBA_STATS: Record<number, { name: string; key?: string }> = {
  0: { name: "GP" }, 1: { name: "GS" }, 2: { name: "MIN", key: "minutes" },
  3: { name: "FGA", key: "fga" }, 4: { name: "FGM", key: "fgm" }, 5: { name: "FG%", key: "fg_pct" },
  6: { name: "FTA", key: "fta" }, 7: { name: "FTM", key: "ftm" }, 8: { name: "FT%", key: "ft_pct" },
  9: { name: "3PTA", key: "fg3a" }, 10: { name: "3PTM", key: "fg3m" }, 11: { name: "3PT%" },
  12: { name: "PTS", key: "pts" }, 13: { name: "OREB", key: "oreb" }, 14: { name: "DREB", key: "dreb" }, 15: { name: "REB", key: "reb" },
  16: { name: "AST", key: "ast" }, 17: { name: "ST", key: "stl" }, 18: { name: "BLK", key: "blk" }, 19: { name: "TO", key: "tov" },
  20: { name: "A/T" }, 21: { name: "PF", key: "pf" }, 27: { name: "DD", key: "dd" }, 28: { name: "TD", key: "td" },
};
export const MADE_ATTEMPTED: Record<number, [string, string]> = {
  9004003: ["fgm", "fga"], 9007006: ["ftm", "fta"], 9010009: ["fg3m", "fg3a"],
};
/** Upper-case totals names for roto standings (RotoStandingInput.totals takes FGM / FGA / FTM / FTA / 3PM / 3PA). */
const MADE_ATTEMPTED_TOTALS: Record<number, [string, string]> = {
  9004003: ["FGM", "FGA"], 9007006: ["FTM", "FTA"], 9010009: ["3PM", "3PA"],
};

/** "373/795" -> [373, 795]; anything else -> null. */
export function madeAttempted(v: unknown): [number, number] | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(str(v));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// ── players ─────────────────────────────────────────────────────────────────

/**
 * Yahoo status -> the engine's injury tag. O -> OUT; INJ, SUSP, NA as they are; P -> PROBABLE (plays), D -> DOUBTFUL, OFS -> OFS (out for the season); Q, GTD, DTD and any code we have not seen ->
 * the code itself when the engine treats it as a game-time decision, else GTD (questionable).
 */
export function injuryTag(p: Pick<YahooPlayer, "status" | "status_code">): string | undefined {
  switch (p.status) {
    case "OK": return undefined;
    case "O": return "OUT";
    case "INJ": return "INJ";
    case "SUSP": return "SUSP";
    case "NA": return "NA";
    default: {
      const c = p.status_code.trim().toUpperCase();
      // Issue #191 (checked live Dec 17): Yahoo sends P (Probable), D (Doubtful) and OFS (Out For Season) as their own codes. They
      // were all collapsed to a game-time decision, so an out-for-season player counted as playing. Keep them apart.
      if (c === "OFS") return "OFS";
      if (c === "P") return "PROBABLE";
      if (c === "D") return "DOUBTFUL";
      return c === "GTD" || c === "DTD" || c === "Q" ? c : "GTD";
    }
  }
}

/** Yahoo's season rank for a player: the current season's actual rank when present, else the overall (preseason) rank. */
export function seasonRank(p: YahooPlayer): number | undefined {
  const seasons = Object.keys(p.ranks).filter((k) => /^S_\d{4}$/.test(k)).sort();
  const latest = seasons.at(-1);
  if (latest) return p.ranks[latest];
  return p.ranks.OR ?? p.ranks.AR;
}

export interface LinkedPlayer extends PlayerRef {
  /** Yahoo's key ("466.p.6014"), for follow-up calls. */
  player_key: string;
  nba_team?: string;
  /** Yahoo's own status code and words ("GTD", "Game Time Decision"), and the body part. For the answer, not the engine. */
  yahoo_status?: string;
  yahoo_status_full?: string;
  injury_note?: string;
  /** Lineup slot on the date read (PG, BN, IL...). */
  slot?: string;
  /** Yahoo has news newer than its last update for this player (the text itself is not in the API). */
  news_flag?: true;
  /** In an IL slot while Yahoo lists him healthy: counted as active (Yahoo's status beats the slot). Say so: the IL spot may be illegal. */
  il_slot_but_healthy?: true;
}

/** A Yahoo player as the engine's PlayerRef (positions without Util/IL, IL slot -> status "IL", status -> injury tag). */
export function toPlayerRef(p: YahooPlayer, opts: { ranks?: boolean } = {}): LinkedPlayer {
  const positions = p.positions.filter((x) => !/^(UTIL|IL\+?|IR\+?|BN|NA)$/i.test(x));
  const out: LinkedPlayer = { name: p.name, player_key: p.player_key };
  if (positions.length) out.positions = positions;
  if (p.nba_team) out.nba_team = p.nba_team;
  // Daniel (Dec 13): Yahoo's injury status beats the slot. A healthy player parked in an IL slot is counted as active.
  if (isIlSlot(p.slot) && p.status !== "OK") out.status = "IL";
  else if (isIlSlot(p.slot)) out.il_slot_but_healthy = true;
  if (p.slot) out.slot = p.slot;
  const tag = injuryTag(p);
  if (tag) out.injury = tag;
  if (p.status_code) out.yahoo_status = p.status_code;
  if (p.status_full) out.yahoo_status_full = p.status_full;
  if (p.injury_note) out.injury_note = p.injury_note;
  if (p.has_recent_notes) out.news_flag = true;
  if (opts.ranks) {
    const rank = seasonRank(p);
    if (rank !== undefined) out.rank = rank;
    if (p.percent_owned !== null) out.pct_rostered = p.percent_owned;
  }
  return out;
}

/** Every other team's roster, as the team check's `league_rosters` takes it (names, positions, slot, IL, injury tag; no stats). Issue #158: positions are kept. */
export function toLeagueRosters(rosters: { team_key: string; team_name: string; players: YahooPlayer[] }[], myTeamKey: string): LeagueRosterInput[] {
  return rosters
    .filter((t) => t.team_key !== myTeamKey)
    .map((t) => ({
      team: t.team_name,
      team_key: t.team_key,
      roster: t.players.map((p) => {
        const r: LeagueRosterInput["roster"][number] = { name: p.name };
        const positions = p.positions.filter((x) => !/^(UTIL|IL\+?|IR\+?|BN|NA)$/i.test(x));
        if (positions.length) r.positions = positions;
        if (p.slot) r.slot = p.slot;
        if (isIlSlot(p.slot) && p.status !== "OK") r.status = "IL";
        const tag = injuryTag(p);
        if (tag) r.injury = tag;
        return r;
      }),
    }));
}

// ── league settings -> league card / request `league` ────────────────────────

export type Format = "h2h_each_category" | "h2h_one_win" | "points" | "roto";
/** Yahoo scoring_type -> the engine's format. Unknown types return undefined (the setup skill asks). */
export function formatOf(scoringType: string): Format | undefined {
  switch (scoringType.trim().toLowerCase()) {
    case "head": return "h2h_each_category";
    case "headone": return "h2h_one_win";
    case "headpoint": case "point": return "points";
    case "roto": return "roto";
    default: return undefined;
  }
}

export interface LinkedLeague {
  league_key: string;
  league_name: string;
  season: number | null;
  current_week: number | null;
  /** Ready for every request's `league`. */
  league: {
    teams: number; roster_spots: number; slots: string[]; il_slots: number; il_eligible_statuses?: string[];
    format?: Format; categories?: string[]; scoring?: Record<string, number>;
    lineup_lock?: "daily" | "weekly"; matchup_periods: MatchupPeriod[];
    season_end?: string; /** Issue #212: Yahoo's start_date. */ season_start?: string; playoffs?: { first_week?: string; teams?: number }; trade_review?: "league_vote" | "commissioner" | "none";
  };
  /** The rest of the league card. */
  card: {
    starters: number; bench_spots: number; weekly_add_limit: number | null; waivers: string | null; uses_faab: boolean;
    trade_deadline: string | null; playoffs: { teams: number | null; start_week: number | null; first_week: string | null; weeks: number | null };
  };
  /** Things read but not verified, or not read: say them when they matter. */
  notes: string[];
}

const ymd = (s: unknown): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(str(s)) ? str(s) : null);
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;

/** Matchup periods longer than a week (NBA Cup knockout, All-Star), from Yahoo's game weeks. */
export function longPeriods(weeks: GameWeek[]): MatchupPeriod[] {
  return weeks.filter((w) => ymd(w.start) && ymd(w.end) && days(w.start, w.end) > 7).map((w) => ({ start: w.start, end: w.end }));
}

/** The league's own matchup periods longer than a week, from the user's team schedule (`/team/{key}/matchups`). */
export function teamPeriods(parsedMatchups: AnyObj): MatchupPeriod[] {
  const seen = new Set<string>();
  const out: MatchupPeriod[] = [];
  for (const m of arr<AnyObj>(content(parsedMatchups)?.team?.matchups?.matchup)) {
    const start = ymd(m?.week_start), end = ymd(m?.week_end);
    if (!start || !end || days(start, end) <= 7 || seen.has(start)) continue;
    seen.add(start);
    out.push({ start, end });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/** `/league/{key}/settings` (raw parsed XML) + `/game/nba/game_weeks` -> the league card and the request's `league`. */
export function linkedLeague(parsedSettings: AnyObj, weeks: GameWeek[]): LinkedLeague {
  const l = content(parsedSettings)?.league ?? {};
  const s = l?.settings ?? {};
  const notes: string[] = [];
  const positions = arr<AnyObj>(s?.roster_positions?.roster_position).map((r) => ({ position: str(r?.position), count: num(r?.count) ?? 0 }));
  const slots: string[] = [];
  let bench = 0, il = 0, ilPlus = 0;
  for (const p of positions) {
    const pos = p.position.toUpperCase();
    if (pos === "BN") bench += p.count;
    else if (pos === "IL" || pos === "IR") il += p.count;
    else if (pos === "IL+" || pos === "IR+") ilPlus += p.count;
    else if (pos === "NA") notes.push(`The league has ${p.count} NA slot(s) (not-active players); they are not counted as roster spots.`);
    else for (let i = 0; i < p.count; i++) slots.push(pos === "UTIL" ? "UTIL" : pos);
  }
  const format = formatOf(str(l?.scoring_type));
  if (!format) notes.push(`Yahoo scoring type "${str(l?.scoring_type)}" is not one the analyst knows: ask the user how the league scores.`);
  const cats = arr<AnyObj>(s?.stat_categories?.stats?.stat).filter((c) => str(c?.is_only_display_stat) !== "1" && str(c?.enabled) !== "0");
  const nameOf = new Map(cats.map((c) => [num(c?.stat_id), str(c?.display_name) || YAHOO_NBA_STATS[num(c?.stat_id) ?? -1]?.name || str(c?.name)]));
  const league: LinkedLeague["league"] = {
    teams: num(l?.num_teams) ?? 0,
    roster_spots: slots.length + bench,
    slots,
    il_slots: il + ilPlus,
    matchup_periods: longPeriods(weeks),
  };
  if (il + ilPlus > 0) {
    league.il_eligible_statuses = ["OUT", "INJ"];
    if (ilPlus > 0) notes.push("The league has IL+ slots; which statuses IL+ accepts was not read (Yahoo's settings page shows it).");
  }
  if (format) league.format = format;
  if (format === "points") {
    const scoring: Record<string, number> = {};
    for (const m of arr<AnyObj>(s?.stat_modifiers?.stats?.stat)) {
      const id = num(m?.stat_id);
      const v = num(m?.value);
      if (id === null || v === null) continue;
      scoring[nameOf.get(id) ?? YAHOO_NBA_STATS[id]?.name ?? `stat ${id}`] = v;
    }
    league.scoring = scoring;
  } else {
    league.categories = cats.map((c) => nameOf.get(num(c?.stat_id)) ?? "");
  }
  const deadline = str(l?.weekly_deadline);
  if (deadline === "" || deadline === "intraday") league.lineup_lock = "daily";
  else notes.push(`Lineup deadline "${deadline}" was not mapped: ask whether lineups lock daily or weekly.`);
  const end = ymd(l?.end_date);
  if (end) league.season_end = end;
  const start = ymd(l?.start_date);
  if (start) league.season_start = start;
  const playoffTeams = num(s?.num_playoff_teams);
  const startWeek = str(s?.uses_playoff) === "0" ? null : num(s?.playoff_start_week);
  const firstWeek = startWeek !== null ? (weeks.find((w) => w.week === startWeek)?.start ?? null) : null;
  if (startWeek !== null && (firstWeek || playoffTeams !== null)) {
    league.playoffs = {};
    if (firstWeek) league.playoffs.first_week = firstWeek;
    if (playoffTeams !== null) league.playoffs.teams = playoffTeams;
  }
  const ratify = str(s?.trade_ratify_type).toLowerCase();
  if (ratify === "vote") league.trade_review = "league_vote";
  else if (ratify === "commish" || ratify === "commissioner") league.trade_review = "commissioner";
  else if (ratify === "none") league.trade_review = "none";
  const endWeek = num(l?.end_week);
  return {
    league_key: str(l?.league_key),
    league_name: str(l?.name),
    season: num(l?.season),
    current_week: num(l?.current_week),
    league,
    card: {
      starters: slots.length,
      bench_spots: bench,
      weekly_add_limit: num(s?.max_weekly_adds),
      waivers: str(s?.waiver_type) || null,
      uses_faab: str(s?.uses_faab) === "1",
      trade_deadline: ymd(s?.trade_end_date),
      playoffs: { teams: playoffTeams, start_week: startWeek, first_week: firstWeek, weeks: startWeek !== null && endWeek !== null ? endWeek - startWeek + 1 : null },
    },
    notes,
  };
}

// ── the user's matchup: opponent and the live score ──────────────────────────

export interface LinkedMatchup {
  week: number | null;
  week_start: string | null;
  /** Last day of the period; differs from the Sunday after week_start in a two-week period. */
  period_end: string | null;
  /** preevent, midevent or postevent. */
  status: string;
  opponent_team_key: string | null;
  opponent_name: string | null;
  /** Ready for `matchup.so_far.you` / `.opponent` (made and attempted shots when Yahoo sends them, else percentages). */
  so_far: { you: Record<string, number>; opponent: Record<string, number> } | null;
  /** Issue #159: each side's games as Yahoo counts them, and the adds used this week. */
  games: { you: MatchupGames | null; opponent: MatchupGames | null };
  notes: string[];
}

/**
 * Yahoo's `team_remaining_games`. `yahoo_completed` also counts a starter who sat out his team's game (checked live Dec 15 on 12
 * finished teams: completed = games played + starters with an all-zero line), so it is not games played: see `gamesPlayed`.
 */
export interface MatchupGames { yahoo_completed: number; live: number; remaining: number; adds_used?: number }

function matchupGames(t: AnyObj | undefined): MatchupGames | null {
  const g = t?.team_remaining_games?.total;
  const done = num(g?.completed_games), live = num(g?.live_games), left = num(g?.remaining_games);
  if (done === null || live === null || left === null) return null;
  const adds = str(t?.roster_adds?.coverage_type) === "week" ? num(t?.roster_adds?.value) : null;
  return { yahoo_completed: done, live, remaining: left, ...(adds !== null ? { adds_used: adds } : {}) };
}

/**
 * Issue #159: games actually played by the starters on one day, from `/team/{key}/roster;date=D/players/stats;type=date;date=D`
 * (raw parsed XML): players in a starting slot with any stat above zero. Bench and injured-list players do not count.
 */
export function gamesPlayed(parsed: AnyObj): number {
  return arr<AnyObj>(content(parsed)?.team?.roster?.players?.player).filter((p) => {
    const slot = str(p?.selected_position?.position);
    if (!slot || isIlSlot(slot) || /^(BN|NA)$/i.test(slot)) return false;
    return arr<AnyObj>(p?.player_stats?.stats?.stat).some((st) => /[1-9]/.test(str(st?.value)));
  }).length;
}

/** Each counting stat divided by games actually played (percentages and the points total left out), to 2 decimals. */
export function perGame(stats: Record<string, number>, games: number): Record<string, number> {
  return Object.fromEntries(Object.entries(stats).filter(([k]) => k !== "points" && !k.endsWith("_pct")).map(([k, v]) => [k, Math.round((v / games) * 100) / 100]));
}

/** Issue #140, for requests built by hand from yahoo_matchup. */
export const todayNote = (today: string) => `Today's games (${today}) have stats in the live score. Unless every game today is final, use so_far_before_today with games_left counted from today.`;

/** Yahoo's own games count beside the games actually played, and each stat per game played. */
export function gamesBlock(games: { you: MatchupGames | null; opponent: MatchupGames | null }, played: { you: number; opponent: number } | null, soFar: { you: Record<string, number>; opponent: Record<string, number> } | null) {
  const side = (k: "you" | "opponent") => ({
    ...(games[k] ?? {}),
    ...(played ? { played: played[k], ...(soFar && played[k] > 0 ? { per_game_played: perGame(soFar[k], played[k]) } : {}) } : {}),
  });
  return { you: side("you"), opponent: side("opponent") };
}

function teamStats(t: AnyObj): Record<string, number> {
  const out: Record<string, number> = {};
  for (const st of arr<AnyObj>(t?.team_stats?.stats?.stat)) {
    const id = num(st?.stat_id);
    if (id === null) continue;
    const pair = MADE_ATTEMPTED[id];
    if (pair) {
      const ma = madeAttempted(st?.value);
      if (ma) { out[pair[0]] = ma[0]; out[pair[1]] = ma[1]; }
      continue;
    }
    const key = YAHOO_NBA_STATS[id]?.key;
    const v = num(st?.value);
    if (key && v !== null && out[key] === undefined) out[key] = v;
  }
  const pts = num(t?.team_points?.total);
  if (pts !== null) out.points = pts;
  // A league that scores A/T but not TO: Yahoo sends the ratio, not turnovers. Turnovers = assists / ratio, rounded (estimated).
  if (out.tov === undefined && out.ast !== undefined) {
    const at = num(arr<AnyObj>(t?.team_stats?.stats?.stat).find((x) => num(x?.stat_id) === 20)?.value);
    if (at !== null && at > 0) { out.tov = Math.round(out.ast / at); out.tov_from_ratio = 1; }
    else if (arr<AnyObj>(t?.team_stats?.stats?.stat).some((x) => num(x?.stat_id) === 20)) out.tov_unknown = 1;
  }
  return out;
}

/** Issue #140: `/team/{key}/stats;type=date;date=D` (raw parsed XML) -> that day's stats in the `so_far` shape (empty when nothing played yet). */
export function dayStats(parsed: AnyObj): Record<string, number> {
  const out = teamStats(content(parsed)?.team ?? {});
  delete out.tov_from_ratio; delete out.tov_unknown;
  return out;
}

const PCT: [string, string, string][] = [["fg_pct", "fgm", "fga"], ["ft_pct", "ftm", "fta"], ["fg3_pct", "fg3m", "fg3a"]];
/**
 * Issue #140: the live score without today's stats (`so_far` minus `today`), for when today's games are still being played:
 * counts are subtracted; a percentage is rebuilt from made/attempted, or left out when Yahoo sent only the percentage
 * (`lost` names it). `points` is subtracted only when today's stats carry it.
 */
export function withoutToday(soFar: Record<string, number>, today: Record<string, number>): { stats: Record<string, number>; lost: string[] } {
  const stats: Record<string, number> = {}, lost: string[] = [];
  const pctKeys = new Set(PCT.map((p) => p[0]));
  for (const [k, v] of Object.entries(soFar)) {
    if (pctKeys.has(k)) continue;
    if (k === "points" && today.points === undefined) continue;
    stats[k] = Math.round((v - (today[k] ?? 0)) * 100) / 100;
  }
  for (const [pk, m, a] of PCT) {
    if (soFar[pk] === undefined) continue;
    if (stats[m] !== undefined && stats[a] !== undefined) { if (stats[a] > 0) stats[pk] = Math.round((stats[m] / stats[a]) * 1000) / 1000; }
    else lost.push(pk);
  }
  return { stats, lost };
}

/** Issue #140: true when a day's stats show anything played. */
export const playedAny = (x: Record<string, number>): boolean => Object.entries(x).some(([k, v]) => k !== "points" && !k.endsWith("_pct") && v !== 0);

/** `/team/{key}/matchups;weeks={w}` or `/league/{key}/scoreboard` (raw parsed XML) -> the user's matchup that week. */
export function linkedMatchup(parsed: AnyObj, myTeamKey: string, week?: number): LinkedMatchup | null {
  const c = content(parsed);
  const all = [...arr<AnyObj>(c?.team?.matchups?.matchup), ...arr<AnyObj>(c?.league?.scoreboard?.matchups?.matchup)];
  const mine = all.filter((m) => arr<AnyObj>(m?.teams?.team).some((t) => str(t?.team_key) === myTeamKey));
  const m = week !== undefined ? mine.find((x) => num(x?.week) === week) : mine[0];
  if (!m) return null;
  const teams = arr<AnyObj>(m?.teams?.team);
  const me = teams.find((t) => str(t?.team_key) === myTeamKey);
  const opp = teams.find((t) => str(t?.team_key) !== myTeamKey);
  const status = str(m?.status);
  const you = me ? teamStats(me) : {};
  const them = opp ? teamStats(opp) : {};
  // Issue #185: in a category league Yahoo's team_points is the categories won so far, not fantasy points; the calculator would
  // read it as PTS and warn that it differs. Kept only in a points league (or when the scoring type is not sent).
  const fmt = formatOf(str(c?.league?.scoring_type));
  if (fmt && fmt !== "points") { delete you.points; delete them.points; }
  const started = status === "midevent" || status === "postevent";
  const notes: string[] = [];
  if (you.tov_from_ratio || them.tov_from_ratio) {
    notes.push("Yahoo sends A/T but not turnovers for this league: turnovers so far are worked out from assists and A/T (off by 1 at most).");
    delete you.tov_from_ratio; delete them.tov_from_ratio;
  }
  if (you.tov_unknown || them.tov_unknown) {
    notes.push("Yahoo sends A/T but not turnovers, and A/T is blank or 0: turnovers so far could not be worked out and count from 0.");
    delete you.tov_unknown; delete them.tov_unknown;
  }
  const blank = (x: Record<string, number>) => Object.values(x).every((v) => v === 0);
  return {
    week: num(m?.week),
    week_start: ymd(m?.week_start),
    period_end: ymd(m?.week_end),
    status,
    opponent_team_key: opp ? str(opp?.team_key) : null,
    opponent_name: opp ? str(opp?.name) : null,
    so_far: started && Object.keys(you).length && Object.keys(them).length && !(blank(you) && blank(them)) ? { you, opponent: them } : null,
    games: { you: matchupGames(me), opponent: matchupGames(opp) },
    notes,
  };
}

// ── standings and the rest of the season ─────────────────────────────────────

export interface LinkedStanding { team_key: string; team: string; rank: number | null; wins: number; losses: number; ties: number; points_for: number | null }

export function linkedStandings(parsed: AnyObj): LinkedStanding[] {
  return arr<AnyObj>(content(parsed)?.league?.standings?.teams?.team).map((t) => {
    const ts = t?.team_standings ?? {};
    return {
      team_key: str(t?.team_key),
      team: str(t?.name),
      rank: num(ts?.rank),
      wins: num(ts?.outcome_totals?.wins) ?? 0,
      losses: num(ts?.outcome_totals?.losses) ?? 0,
      ties: num(ts?.outcome_totals?.ties) ?? 0,
      points_for: num(ts?.points_for),
    };
  });
}

/** Roto: each team's season totals under the league's category names, plus made/attempted counts when Yahoo sends them. */
export function rotoTotals(parsed: AnyObj, categories: { stat_id: number; name: string }[]): { team_key: string; team: string; totals: Record<string, number> }[] {
  const nameOf = new Map(categories.map((c) => [c.stat_id, c.name]));
  return arr<AnyObj>(content(parsed)?.league?.standings?.teams?.team).map((t) => {
    const totals: Record<string, number> = {};
    for (const st of arr<AnyObj>(t?.team_stats?.stats?.stat)) {
      const id = num(st?.stat_id);
      if (id === null) continue;
      const pair = MADE_ATTEMPTED_TOTALS[id];
      if (pair) {
        const ma = madeAttempted(st?.value);
        if (ma) { totals[pair[0]] = ma[0]; totals[pair[1]] = ma[1]; }
        continue;
      }
      const name = nameOf.get(id);
      const v = num(st?.value);
      if (name && v !== null) totals[name] = v;
    }
    return { team_key: str(t?.team_key), team: str(t?.name), totals };
  });
}

/** The league's scored categories with their ids (for rotoTotals), from raw settings. */
export function scoredCategories(parsedSettings: AnyObj): { stat_id: number; name: string }[] {
  const s = content(parsedSettings)?.league?.settings ?? {};
  return arr<AnyObj>(s?.stat_categories?.stats?.stat)
    .filter((c) => str(c?.is_only_display_stat) !== "1" && str(c?.enabled) !== "0")
    .map((c) => ({ stat_id: num(c?.stat_id) ?? -1, name: str(c?.display_name) || YAHOO_NBA_STATS[num(c?.stat_id) ?? -1]?.name || str(c?.name) }));
}

/** `/team/{key}/matchups` -> the user's matchups not finished yet, before the playoffs (outlook `remaining`, without rosters). */
export function remainingMatchups(parsed: AnyObj, myTeamKey: string, playoffStartWeek: number | null): { week: number; week_start: string; opponent_team_key: string | null; opponent_name: string | null; status: string }[] {
  const out: { week: number; week_start: string; opponent_team_key: string | null; opponent_name: string | null; status: string }[] = [];
  for (const m of arr<AnyObj>(content(parsed)?.team?.matchups?.matchup)) {
    const week = num(m?.week);
    const start = ymd(m?.week_start);
    const status = str(m?.status);
    if (week === null || !start || status === "postevent") continue;
    if (playoffStartWeek !== null && week >= playoffStartWeek) continue;
    if (str(m?.is_playoffs) === "1" || str(m?.is_consolation) === "1") continue;
    const opp = arr<AnyObj>(m?.teams?.team).find((t) => str(t?.team_key) !== myTeamKey);
    out.push({ week, week_start: start, opponent_team_key: opp ? str(opp.team_key) : null, opponent_name: opp ? str(opp.name) : null, status });
  }
  return out.sort((a, b) => a.week - b.week);
}

// ── status alerts ────────────────────────────────────────────────────────────

export interface StatusEntry { name: string; status: string; note: string; news: boolean; seen: string }
export type StatusState = { team_key: string; checked: string; players: Record<string, StatusEntry> };
export interface StatusChange { name: string; player_key: string; from: string; to: string; injury_note?: string; news?: true; kind: "status" | "news" | "added" | "removed" }

const statusWord = (code: string) => code || "healthy";

/**
 * Compares the user's own roster with the last check. Returns what changed (status codes, a new Yahoo news flag, players added
 * or gone) and the new state to keep. Only the user's own players are kept, and an old state (over 30 days) counts as none.
 */
export function statusChanges(prev: StatusState | null, teamKey: string, players: YahooPlayer[], now: string): { changes: StatusChange[]; state: StatusState; first_check: boolean } {
  const fresh = prev && prev.team_key === teamKey && Date.parse(now) - Date.parse(prev.checked) < 30 * 86400000 ? prev : null;
  const state: StatusState = { team_key: teamKey, checked: now, players: {} };
  const changes: StatusChange[] = [];
  for (const p of players) {
    const entry: StatusEntry = { name: p.name, status: p.status_code, note: p.injury_note, news: p.has_recent_notes, seen: now };
    state.players[p.player_key] = entry;
    if (!fresh) continue;
    const was = fresh.players[p.player_key];
    if (!was) { changes.push({ name: p.name, player_key: p.player_key, from: "not on roster", to: statusWord(p.status_code), kind: "added" }); continue; }
    if (was.status !== p.status_code) {
      const c: StatusChange = { name: p.name, player_key: p.player_key, from: statusWord(was.status), to: statusWord(p.status_code), kind: "status" };
      if (p.injury_note) c.injury_note = p.injury_note;
      changes.push(c);
    } else if (p.has_recent_notes && !was.news) {
      changes.push({ name: p.name, player_key: p.player_key, from: statusWord(was.status), to: statusWord(p.status_code), news: true, kind: "news" });
    }
  }
  if (fresh) for (const [key, was] of Object.entries(fresh.players)) {
    if (!state.players[key]) changes.push({ name: was.name, player_key: key, from: statusWord(was.status), to: "not on roster", kind: "removed" });
  }
  return { changes, state, first_check: !fresh };
}

export { leagueKeyOf };
