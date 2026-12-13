/**
 * The shared Yahoo Fantasy reader: one small module for every Yahoo read the site makes
 * (and, later, the plugin's connector and the ownership job).
 *
 * Rules it follows (Yahoo Fantasy API agreement, Daniel's Dec 12 plan):
 * - Read live with the signed-in user's own token; nothing here stores or caches.
 * - YahooClient paces calls to 1 a second and backs off on HTTP 999 / 429 / 5xx.
 * - Managers' email addresses are stripped as soon as a response is parsed (client.ts).
 * - Unknown player status codes (GTD, DTD...) are treated as questionable.
 *
 * Each read is a fetch (`read*`) plus a pure parser (`parse*`), so the parsers can be
 * tested on recorded, anonymised responses without a token.
 */
import type { YahooClient } from "./client";

// Yahoo XML parses to loosely shaped objects; every field is checked where it is read.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

// ── helpers ─────────────────────────────────────────────────────────────────

export function arr<T = AnyObj>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null || (v as unknown) === "") return [];
  return Array.isArray(v) ? v : [v];
}

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === "" || v === "-") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string {
  return v === undefined || v === null ? "" : String(v);
}

function content(parsed: AnyObj): AnyObj {
  return parsed?.fantasy_content ?? {};
}

/** "466.l.1234.t.5" -> "466.l.1234" */
export function leagueKeyOf(teamKey: string): string {
  return teamKey.replace(/\.t\.\d+$/, "");
}

const LEAGUE_KEY_RE = /^\d+\.l\.\d+$/;
const TEAM_KEY_RE = /^\d+\.l\.\d+\.t\.\d+$/;
const PLAYER_KEY_RE = /^\d+\.p\.\d+$/;

export function assertLeagueKey(k: string): string {
  if (!LEAGUE_KEY_RE.test(k)) throw new Error("Bad league key");
  return k;
}
export function assertTeamKey(k: string): string {
  if (!TEAM_KEY_RE.test(k)) throw new Error("Bad team key");
  return k;
}

// ── players ─────────────────────────────────────────────────────────────────

/** Our status vocabulary. Anything Yahoo sends that we don't know becomes "Q". */
export type PlayerStatus = "OK" | "Q" | "O" | "INJ" | "SUSP" | "NA";

export function normaliseStatus(code: unknown): PlayerStatus {
  const c = str(code).trim().toUpperCase();
  if (!c) return "OK";
  if (c === "O" || c === "OUT") return "O";
  if (c === "INJ" || c === "IL" || c === "IL+" || c === "IR") return "INJ";
  if (c === "SUSP") return "SUSP";
  if (c === "NA") return "NA";
  return "Q"; // Q, GTD, DTD, P and anything new
}

export type YahooRanks = { [rankType: string]: number };

export type YahooPlayer = {
  player_key: string;
  name: string;
  nba_team: string;
  positions: string[];
  /** Slot on the roster for the requested date (PG, BN, IL...), when Yahoo sends it. */
  slot: string | null;
  status: PlayerStatus;
  /** Yahoo's own code, kept for display ("GTD", "O"). */
  status_code: string;
  status_full: string;
  injury_note: string;
  undroppable: boolean;
  has_recent_notes: boolean;
  percent_owned: number | null;
  percent_owned_delta: number | null;
  ranks: YahooRanks;
  /** "freeagents", "waivers" or "team", when asked for with out=ownership. */
  ownership: string | null;
  owner_team_key: string | null;
};

const IL_SLOTS = new Set(["IL", "IL+", "IR", "IR+"]);

export function isIlSlot(slot: string | null): boolean {
  return slot !== null && IL_SLOTS.has(slot.toUpperCase());
}

export function parsePlayer(p: AnyObj): YahooPlayer {
  const ranks: YahooRanks = {};
  for (const r of arr(p?.player_ranks?.player_rank)) {
    const type = str(r?.rank_type);
    const season = str(r?.rank_season);
    const value = num(r?.rank_value);
    if (type && value !== null) ranks[season ? `${type}_${season}` : type] = value;
  }
  const po = p?.percent_owned;
  return {
    player_key: str(p?.player_key),
    name: str(p?.name?.full) || `${str(p?.name?.first)} ${str(p?.name?.last)}`.trim(),
    nba_team: str(p?.editorial_team_abbr).toUpperCase(),
    positions: arr(p?.eligible_positions?.position).map(str).filter(Boolean),
    slot: p?.selected_position?.position !== undefined ? str(p.selected_position.position) : null,
    status: normaliseStatus(p?.status),
    status_code: str(p?.status),
    status_full: str(p?.status_full),
    injury_note: str(p?.injury_note),
    undroppable: str(p?.is_undroppable) === "1",
    has_recent_notes: str(p?.has_recent_player_notes) === "1",
    percent_owned: po ? num(po.value) : null,
    percent_owned_delta: po ? num(po.delta) : null,
    ranks,
    ownership: p?.ownership?.ownership_type !== undefined ? str(p.ownership.ownership_type) : null,
    owner_team_key: p?.ownership?.owner_team_key !== undefined ? str(p.ownership.owner_team_key) : null,
  };
}

function parsePlayers(node: AnyObj | undefined): YahooPlayer[] {
  return arr(node?.player).map(parsePlayer);
}

// ── my leagues and teams ─────────────────────────────────────────────────────

export type MyTeam = {
  league_key: string;
  league_name: string;
  season: number | null;
  scoring_type: string;
  num_teams: number | null;
  team_key: string;
  team_name: string;
};

/** Parse /users;use_login=1/games;game_keys=nba/teams */
export function parseMyTeams(parsed: AnyObj): Omit<MyTeam, "league_name" | "season" | "scoring_type" | "num_teams">[] {
  const out: Omit<MyTeam, "league_name" | "season" | "scoring_type" | "num_teams">[] = [];
  for (const user of arr(content(parsed)?.users?.user)) {
    for (const game of arr(user?.games?.game)) {
      for (const t of arr(game?.teams?.team)) {
        const team_key = str(t?.team_key);
        if (!TEAM_KEY_RE.test(team_key)) continue;
        out.push({ league_key: leagueKeyOf(team_key), team_key, team_name: str(t?.name) });
      }
    }
  }
  return out;
}

export type LeagueInfo = { league_key: string; name: string; season: number | null; scoring_type: string; num_teams: number | null };

/** Parse /users;use_login=1/games;game_keys=nba/leagues */
export function parseMyLeagues(parsed: AnyObj): LeagueInfo[] {
  const out: LeagueInfo[] = [];
  for (const user of arr(content(parsed)?.users?.user)) {
    for (const game of arr(user?.games?.game)) {
      for (const l of arr(game?.leagues?.league)) out.push(parseLeagueInfo(l));
    }
  }
  return out;
}

function parseLeagueInfo(l: AnyObj): LeagueInfo {
  return {
    league_key: str(l?.league_key),
    name: str(l?.name),
    season: num(l?.season),
    scoring_type: str(l?.scoring_type),
    num_teams: num(l?.num_teams),
  };
}

/** The signed-in user's NBA teams this season, with each league's name (2 calls). */
export async function readMyTeams(client: YahooClient): Promise<MyTeam[]> {
  const [teams, leagues] = await Promise.all([
    client.get<AnyObj>("/users;use_login=1/games;game_keys=nba/teams"),
    client.get<AnyObj>("/users;use_login=1/games;game_keys=nba/leagues"),
  ]);
  const byKey = new Map(parseMyLeagues(leagues).map((l) => [l.league_key, l]));
  return parseMyTeams(teams).map((t) => {
    const l = byKey.get(t.league_key);
    return {
      ...t,
      league_name: l?.name ?? t.league_key,
      season: l?.season ?? null,
      scoring_type: l?.scoring_type ?? "",
      num_teams: l?.num_teams ?? null,
    };
  });
}

// ── league settings ──────────────────────────────────────────────────────────

export type RosterSlot = { position: string; count: number };
export type StatCat = { stat_id: number; display_name: string; sort_order: number; display_only: boolean };

export type LeagueSettings = LeagueInfo & {
  roster_slots: RosterSlot[];
  /** Roster size without IL slots (what the Health Check calls "roster spots"). */
  roster_spots: number;
  il_spots: number;
  stat_categories: StatCat[];
  max_weekly_adds: number | null;
};

export function parseSettings(parsed: AnyObj): LeagueSettings {
  const league = content(parsed)?.league ?? {};
  const s = league?.settings ?? {};
  const roster_slots: RosterSlot[] = arr(s?.roster_positions?.roster_position).map((r) => ({
    position: str(r?.position),
    count: num(r?.count) ?? 0,
  }));
  const il_spots = roster_slots.filter((r) => IL_SLOTS.has(r.position.toUpperCase())).reduce((a, r) => a + r.count, 0);
  const total = roster_slots.reduce((a, r) => a + r.count, 0);
  return {
    ...parseLeagueInfo(league),
    roster_slots,
    roster_spots: total - il_spots,
    il_spots,
    stat_categories: arr(s?.stat_categories?.stats?.stat).map((c) => ({
      stat_id: num(c?.stat_id) ?? 0,
      display_name: str(c?.display_name),
      sort_order: num(c?.sort_order) ?? 1,
      display_only: str(c?.is_only_display_stat) === "1",
    })),
    max_weekly_adds: num(s?.max_weekly_adds),
  };
}

export async function readSettings(client: YahooClient, leagueKey: string): Promise<LeagueSettings> {
  return parseSettings(await client.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/settings`));
}

// ── rosters ──────────────────────────────────────────────────────────────────

export type TeamRoster = { team_key: string; team_name: string; players: YahooPlayer[] };

export function parseRoster(parsed: AnyObj): TeamRoster {
  const team = content(parsed)?.team ?? {};
  return { team_key: str(team?.team_key), team_name: str(team?.name), players: parsePlayers(team?.roster?.players) };
}

/** One team's roster for a date (YYYY-MM-DD, default today in Yahoo's time). */
export async function readRoster(client: YahooClient, teamKey: string, date?: string): Promise<TeamRoster> {
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `;date=${date}` : "";
  return parseRoster(await client.get<AnyObj>(`/team/${assertTeamKey(teamKey)}/roster${d}`));
}

export function parseAllRosters(parsed: AnyObj): TeamRoster[] {
  return arr(content(parsed)?.league?.teams?.team).map((t) => ({
    team_key: str(t?.team_key),
    team_name: str(t?.name),
    players: parsePlayers(t?.roster?.players),
  }));
}

/** Every team's roster in a league, in one call. */
export async function readAllRosters(client: YahooClient, leagueKey: string): Promise<TeamRoster[]> {
  return parseAllRosters(await client.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/teams/roster`));
}

// ── free agents and player lookups ───────────────────────────────────────────

export type RankWindow = "lastweek" | "lastmonth" | "season";
export const RANK_WINDOWS: RankWindow[] = ["lastweek", "lastmonth", "season"];

export function parseLeaguePlayers(parsed: AnyObj): YahooPlayer[] {
  return parsePlayers(content(parsed)?.league?.players);
}

/**
 * Available players (free agents and waivers) in the user's league, best first by Yahoo's
 * actual rank over the window, with status, % rostered, ranks and ownership.
 */
export async function readFreeAgents(
  client: YahooClient,
  leagueKey: string,
  window: RankWindow = "lastweek",
  count = 25,
): Promise<YahooPlayer[]> {
  const w = RANK_WINDOWS.includes(window) ? window : "lastweek";
  const n = Math.max(1, Math.min(25, Math.floor(count)));
  return parseLeaguePlayers(
    await client.get<AnyObj>(
      `/league/${assertLeagueKey(leagueKey)}/players;status=A;sort=AR;sort_type=${w};count=${n};out=percent_owned,ranks,ownership`,
    ),
  );
}

/** Specific players in a league's context (status, ranks, % rostered, who owns them). Max 25 keys. */
export async function readPlayers(client: YahooClient, leagueKey: string, playerKeys: string[]): Promise<YahooPlayer[]> {
  const keys = playerKeys.filter((k) => PLAYER_KEY_RE.test(k)).slice(0, 25);
  if (keys.length === 0) return [];
  return parseLeaguePlayers(
    await client.get<AnyObj>(
      `/league/${assertLeagueKey(leagueKey)}/players;player_keys=${keys.join(",")};out=percent_owned,ranks,ownership`,
    ),
  );
}

// ── standings, scoreboard, transactions, draft, weeks ───────────────────────

export type StandingRow = {
  team_key: string;
  team_name: string;
  rank: number | null;
  wins: number;
  losses: number;
  ties: number;
  games_back: number | null;
};

export function parseStandings(parsed: AnyObj): StandingRow[] {
  const league = content(parsed)?.league ?? {};
  return arr(league?.standings?.teams?.team).map((t) => {
    const ts = t?.team_standings ?? {};
    return {
      team_key: str(t?.team_key),
      team_name: str(t?.name),
      rank: num(ts?.rank),
      wins: num(ts?.outcome_totals?.wins) ?? 0,
      losses: num(ts?.outcome_totals?.losses) ?? 0,
      ties: num(ts?.outcome_totals?.ties) ?? 0,
      games_back: num(ts?.games_back),
    };
  });
}

export async function readStandings(client: YahooClient, leagueKey: string): Promise<StandingRow[]> {
  return parseStandings(await client.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/standings`));
}

export type MatchupTeam = {
  team_key: string;
  team_name: string;
  /** Plain numeric stats by stat_id. Made/attempted pairs are left out (see `made_attempted`). */
  stats: Record<number, number | null>;
  /** Display-only "made/attempted" stats such as FGM/A (9004003) and FTM/A (9007006), e.g. "373/795". */
  made_attempted: Record<number, { made: number; attempted: number }>;
};
export type Matchup = { week: number | null; status: string; teams: MatchupTeam[]; winners: { stat_id: number; winner_team_key: string | null; tied: boolean }[] };

export function parseScoreboard(parsed: AnyObj): Matchup[] {
  const league = content(parsed)?.league ?? {};
  return arr(league?.scoreboard?.matchups?.matchup).map((m) => ({
    week: num(m?.week),
    status: str(m?.status),
    teams: arr(m?.teams?.team).map((t) => {
      const stats: Record<number, number | null> = {};
      const made_attempted: Record<number, { made: number; attempted: number }> = {};
      for (const s of arr(t?.team_stats?.stats?.stat)) {
        const id = num(s?.stat_id);
        if (id === null) continue;
        const pair = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(str(s?.value));
        if (pair) made_attempted[id] = { made: Number(pair[1]), attempted: Number(pair[2]) };
        else stats[id] = num(s?.value);
      }
      return { team_key: str(t?.team_key), team_name: str(t?.name), stats, made_attempted };
    }),
    winners: arr(m?.stat_winners?.stat_winner).map((w) => ({
      stat_id: num(w?.stat_id) ?? 0,
      winner_team_key: w?.winner_team_key !== undefined ? str(w.winner_team_key) : null,
      tied: str(w?.is_tied) === "1",
    })),
  }));
}

export async function readScoreboard(client: YahooClient, leagueKey: string, week?: number): Promise<Matchup[]> {
  const w = week && Number.isInteger(week) && week > 0 ? `;week=${week}` : "";
  return parseScoreboard(await client.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/scoreboard${w}`));
}

export type Transaction = {
  key: string;
  type: string;
  status: string;
  timestamp: number | null;
  moves: { player_key: string; name: string; type: string; from_team_key: string | null; to_team_key: string | null }[];
};

export function parseTransactions(parsed: AnyObj): Transaction[] {
  const league = content(parsed)?.league ?? {};
  return arr(league?.transactions?.transaction).map((t) => ({
    key: str(t?.transaction_key),
    type: str(t?.type),
    status: str(t?.status),
    timestamp: num(t?.timestamp),
    moves: arr(t?.players?.player).map((p) => {
      const d = p?.transaction_data ?? {};
      return {
        player_key: str(p?.player_key),
        name: str(p?.name?.full),
        type: str(d?.type),
        from_team_key: d?.source_team_key !== undefined ? str(d.source_team_key) : null,
        to_team_key: d?.destination_team_key !== undefined ? str(d.destination_team_key) : null,
      };
    }),
  }));
}

export async function readTransactions(client: YahooClient, leagueKey: string, count = 25): Promise<Transaction[]> {
  const n = Math.max(1, Math.min(25, Math.floor(count)));
  return parseTransactions(await client.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/transactions;count=${n}`));
}

export type DraftPick = { pick: number | null; round: number | null; team_key: string; player_key: string };

export function parseDraftResults(parsed: AnyObj): DraftPick[] {
  const league = content(parsed)?.league ?? {};
  return arr(league?.draft_results?.draft_result).map((d) => ({
    pick: num(d?.pick),
    round: num(d?.round),
    team_key: str(d?.team_key),
    player_key: str(d?.player_key),
  }));
}

export async function readDraftResults(client: YahooClient, leagueKey: string): Promise<DraftPick[]> {
  return parseDraftResults(await client.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/draftresults`));
}

export type GameWeek = { week: number; start: string; end: string };

export function parseGameWeeks(parsed: AnyObj): GameWeek[] {
  const game = content(parsed)?.game ?? {};
  return arr(game?.game_weeks?.game_week)
    .map((w) => ({ week: num(w?.week) ?? 0, start: str(w?.start), end: str(w?.end) }))
    .filter((w) => w.week > 0);
}

export async function readGameWeeks(client: YahooClient): Promise<GameWeek[]> {
  return parseGameWeeks(await client.get<AnyObj>("/game/nba/game_weeks"));
}
