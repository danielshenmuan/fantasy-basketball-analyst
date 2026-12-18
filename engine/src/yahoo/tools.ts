/**
 * Yahoo-linked mode: the connector's tools. Each one reads Yahoo live (through the vendored reader and client: 1 call a second,
 * backoff on HTTP 999 / 429 / 5xx, manager emails stripped) and answers in the shapes the skills already send to analyze.mjs.
 * Nothing is cached; only the sign-in and the user's own players' status codes (for status alerts, 30 days at most) are kept.
 */
import { categoryCode } from "../anycat";
import { addDays } from "../availability";
import { buildAuthorizeUrl, exchangeCode, YahooClient } from "./vendor/client";
import {
  arr, assertLeagueKey, assertTeamKey, leagueKeyOf, parseAllRosters, parseGameWeeks, parseLeaguePlayers, parseMyLeagues, parseMyTeams,
  isIlSlot, parseRoster, type YahooPlayer,
} from "./vendor/reader";
import {
  dayStats, formatOf, gamesBlock, gamesPlayed, linkedLeague, linkedMatchup, playedAny, teamPeriods, withoutToday, linkedStandings, remainingMatchups, rotoTotals, scoredCategories, statusChanges, todayNote, toLeagueRosters,
  toPlayerRef, type StatusState,
} from "./map";
import { analyzeYahooMatchup, type MatchupReads } from "./matchup-run";
import { AnalysisError, type RunDeps } from "./run-common";
import { analyzeYahooWaiver, MAX_CONSIDER, type WaiverReads } from "./waiver-run";
import { analyzeYahooTeamCheck } from "./team-check-run";
import { analyzeYahooTrade } from "./trade-run";
import { analyzeYahooOutlook } from "./outlook-run";
import { espnSchedule } from "../schedule";
import { loadSnapshot } from "../snapshot-load";
import { fileURLToPath } from "node:url";
import { brokerBase, brokerExchange, brokerStartUrl, freshViaBroker } from "./broker";
import { pendingLoopback, startLoopback, withHandoff } from "./loopback";
import { appKeys, loadSignIn, readStatus, saveSignIn, signOut, statusPath, writePrivate } from "./session";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;
export interface Getter { get<T = unknown>(path: string): Promise<T> }

export const ATTRIBUTION = "Fantasy data provided by Yahoo Fantasy (https://sports.yahoo.com/fantasy/)";
const REDIRECT = "oob";

export class NotSignedIn extends Error {}

const NOT_STARTED = "Every team is 0-0 with no rank: the league may not have drafted yet, or it is inactive this season. Do not run the outlook here.";
const notStarted = (rows: { wins: number; losses: number; ties: number; rank: number | null }[]) =>
  rows.length > 0 && rows.every((t) => t.wins + t.losses + t.ties === 0 && t.rank === null);
const EMPTY_ROSTER = "No players on this roster: the league may not have drafted yet, or it is inactive this season.";

/** Engine category code -> Yahoo NBA stat id, for sorting the free-agent list by a category. */
const SORT_STAT: Record<string, number> = {
  MIN: 2, FGA: 3, FGM: 4, "FG%": 5, FTA: 6, FTM: 7, "FT%": 8, "3PA": 9, "3PM": 10, "3P%": 11, PTS: 12, OREB: 13, DREB: 14, REB: 15,
  AST: 16, STL: 17, BLK: 18, TO: 19, "A/T": 20, PF: 21, DD: 27, TD: 28,
};
const WINDOWS = { last7: "lastweek", last30: "lastmonth", season: "season" } as const;
type Window = keyof typeof WINDOWS;

interface Tool {
  name: string;
  description: string;
  inputSchema: AnyObj;
  /** Reads Yahoo (needs a sign-in). */
  yahoo: boolean;
  run(args: AnyObj, y: Getter): Promise<unknown>;
}

const s = (type: string, description: string, extra: AnyObj = {}) => ({ type, description, ...extra });
const obj = (properties: AnyObj, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const LEAGUE = s("string", "Yahoo league key, e.g. 466.l.12345 (from yahoo_my_teams).");
const TEAM = s("string", "Yahoo team key, e.g. 466.l.12345.t.3 (from yahoo_my_teams).");

const ymd = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
/**
 * Issue #141: today in US Eastern time. Yahoo's own "today" turns over on Pacific time (checked live Dec 13: at 1:43 AM ET a
 * roster read with no date came back for the day before), so reads that mean "today" send this date.
 */
export const easternToday = (now = new Date()): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
/** Issue #146: the league's own season's game key ("410" in "410.l.46885"), so a past league reads its own weeks. */
const gameKeyOf = (leagueKey: string) => leagueKey.split(".l.")[0]!;

async function myTeams(y: Getter) {
  const teams = parseMyTeams(await y.get<AnyObj>("/users;use_login=1/games;game_keys=nba/teams"));
  const leagues = parseMyLeagues(await y.get<AnyObj>("/users;use_login=1/games;game_keys=nba/leagues"));
  const byKey = new Map(leagues.map((l) => [l.league_key, l]));
  return teams.map((t) => {
    const l = byKey.get(t.league_key);
    return { league_key: t.league_key, league_name: l?.name ?? t.league_key, team_key: t.team_key, team_name: t.team_name,
      teams: l?.num_teams ?? null, format: formatOf(l?.scoring_type ?? "") ?? l?.scoring_type ?? null, season: l?.season ?? null };
  });
}

/** Settings and weeks; with the user's team, two-week periods come from that league's own schedule (1 more call). */
async function leagueOf(y: Getter, leagueKey: string, teamKey?: string, matchups?: AnyObj) {
  const settings = await y.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/settings`);
  const weeks = parseGameWeeks(await y.get<AnyObj>(`/game/${gameKeyOf(assertLeagueKey(leagueKey))}/game_weeks`));
  const linked = linkedLeague(settings, weeks);
  const sched = matchups ?? (teamKey ? await y.get<AnyObj>(`/team/${assertTeamKey(teamKey)}/matchups`) : undefined);
  if (sched) linked.league.matchup_periods = teamPeriods(sched);
  else linked.notes.push("Two-week periods are Yahoo's NBA-wide weeks: pass team_key to read this league's own schedule.");
  return { settings, weeks, linked };
}

/**
 * One roster for `date` (default: today in Eastern time, issue #141). A league whose season has ended has no roster for
 * today's date, so a default read that fails is retried with Yahoo's own day.
 */
async function roster(y: Getter, teamKey: string, date?: string) {
  const path = `/team/${assertTeamKey(teamKey)}/roster`;
  if (ymd(date)) return parseRoster(await y.get<AnyObj>(`${path};date=${date}`));
  try { return parseRoster(await y.get<AnyObj>(`${path};date=${easternToday()}`)); }
  catch { return parseRoster(await y.get<AnyObj>(path)); }
}

/** Several teams' rosters for one day, with the lineup each manager has set, in 1 Yahoo call. Team key -> players. */
async function teamsRoster(y: Getter, teamKeys: string[], date: string): Promise<Map<string, YahooPlayer[]>> {
  const parsed = await y.get<AnyObj>(`/teams;team_keys=${teamKeys.map(assertTeamKey).join(",")}/roster;date=${date}`);
  return new Map(arr<AnyObj>(parsed?.fantasy_content?.teams?.team).map((team) => {
    const r = parseRoster({ fantasy_content: { team } });
    return [r.team_key, r.players] as const;
  }));
}

/** Issue #159: actual games played by both sides' starters, day by day. 2 Yahoo calls a day. */
async function readPlayed(y: Getter, you: string, opponent: string, from: string, to: string): Promise<{ you: number; opponent: number }> {
  const out = { you: 0, opponent: 0 };
  for (let day = from; day <= to; day = addDays(day, 1))
    for (const [side, key] of [["you", you], ["opponent", opponent]] as const)
      out[side] += gamesPlayed(await y.get<AnyObj>(`/team/${assertTeamKey(key)}/roster;date=${day}/players/stats;type=date;date=${day}`));
  return out;
}

/** Every roster in the league for today in Eastern time (issue #141), with the same fallback. */
async function allRosters(y: Getter, leagueKey: string) {
  const path = `/league/${assertLeagueKey(leagueKey)}/teams/roster`;
  try { return parseAllRosters(await y.get<AnyObj>(`${path};date=${easternToday()}`)); }
  catch { return parseAllRosters(await y.get<AnyObj>(path)); }
}

/** Issue #147: a player in an IL slot whom Yahoo lists healthy counts as active, so say why the roster is over. */
const healthyInIl = (players: YahooPlayer[]): string[] => players.filter((p) => isIlSlot(p.slot) && p.status === "OK").map((p) =>
  `${p.name} sits in an IL slot but Yahoo lists him healthy, so he counts as an active player: the roster is one over until he is moved back or someone is dropped.`);

/** Ranks and % rostered for players, 25 keys a call, in the league's context. */
async function withRanks(y: Getter, leagueKey: string, players: YahooPlayer[]): Promise<YahooPlayer[]> {
  const extra = new Map<string, YahooPlayer>();
  for (let i = 0; i < players.length; i += 25) {
    const keys = players.slice(i, i + 25).map((p) => p.player_key).filter((k) => /^\d+\.p\.\d+$/.test(k));
    if (!keys.length) continue;
    const got = parseLeaguePlayers(await y.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/players;player_keys=${keys.join(",")};out=percent_owned,ranks`));
    for (const p of got) extra.set(p.player_key, p);
  }
  return players.map((p) => {
    const e = extra.get(p.player_key);
    return e ? { ...p, ranks: e.ranks, percent_owned: e.percent_owned, percent_owned_delta: e.percent_owned_delta } : p;
  });
}

/** The league's available players, one list per sort (a category, or "yahoo_rank"): 25 players and 1 Yahoo call each. */
async function freeAgentLists(y: Getter, leagueKey: string, sorts: string[], window: Window, status: "FA" | "A"): Promise<{ lists: AnyObj[]; notes: string[] }> {
  const notes: string[] = [];
  const asked: { by: string; sort: string }[] = [];
  for (const by of sorts) {
    let sort: string;
    if (by === "yahoo_rank" || by === "pct_rostered") sort = "AR";
    else {
      const code = categoryCode(by);
      const id = code ? SORT_STAT[code] : undefined;
      if (id === undefined) { notes.push(`"${by}" is not a category Yahoo can sort by: skipped.`); continue; }
      sort = String(id);
      if (code === "TO" || code === "PF") {
        // Checked live (Dec 13): sorted by fewest, the list is players who have not played. Not a pickup list.
        notes.push(`${by} is lower-is-better: a list sorted by fewest is players who have not played, so it was skipped (the other lists cover it).`);
        continue;
      }
    }
    asked.push({ by, sort });
  }
  // Issue #173: sent together. The client still starts at most one Yahoo call a second; the replies overlap instead of queueing.
  const lists = await Promise.all(asked.map(async ({ by, sort }) => {
    const players = parseLeaguePlayers(await y.get<AnyObj>(
      `/league/${leagueKey}/players;status=${status};sort=${sort};sort_type=${WINDOWS[window]};count=25;out=percent_owned,ranks,ownership`,
    ));
    return {
      by: sort === "AR" ? "yahoo_rank" : by,
      window,
      players: players.map((p) => ({ ...toPlayerRef(p, { ranks: true }), ...(p.ownership === "waivers" ? { on_waivers: true } : {}) })),
    } as AnyObj;
  }));
  return { lists, notes };
}

/** Apostrophes as people and Yahoo type them; normalised away when names are compared. */
const APOS = /['’‘`´]/g, HAS_APOS = /['’‘`´]/;
/**
 * Players in the league's context by name (null when nothing searchable is left). Live (Dec 16): Yahoo answers 400 to a search
 * with an apostrophe (De'Aaron), so such a name is searched by its longest word without one and the results are kept to the
 * names that match the whole name, apostrophes aside.
 */
export async function searchPlayers(y: Getter, leagueKey: string, name: string): Promise<YahooPlayer[] | null> {
  const clean = name.replace(/[^\p{L}\p{N} .'’‘`´-]/gu, "").trim();
  if (!clean) return null;
  const words = clean.split(/\s+/);
  const q = HAS_APOS.test(clean) ? words.filter((w) => !HAS_APOS.test(w)).sort((a, b) => b.length - a.length)[0] ?? clean.replace(APOS, "") : clean;
  const found = parseLeaguePlayers(await y.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/players;search=${encodeURIComponent(q)};out=percent_owned,ranks,ownership`));
  if (q === clean) return found;
  const norm = (x: string) => x.replace(APOS, "").toLowerCase();
  const whole = found.filter((p) => norm(p.name).includes(norm(clean)));
  return whole.length ? whole : found;
}

const SNAPSHOT_URL = "https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json";
let depsOverride: Partial<RunDeps> | undefined;
/** Tests inject the schedule, the snapshot and today, for every one-call analysis. */
export const setRunDeps = (d: Partial<RunDeps> | undefined) => { depsOverride = d; };
/** The older name, kept for the matchup tests. */
export const setMatchupDeps = setRunDeps;
const runDeps = (): RunDeps => ({
  schedule: espnSchedule(),
  snapshot: () => loadSnapshot(SNAPSHOT_URL, fileURLToPath(new URL("../../team-check/data/snapshot.json", import.meta.url))),
  today: easternToday(),
  ...depsOverride,
});

/** Everything the one-call analyses read from Yahoo, wired to this sign-in. Shared so each tool reads the same way. */
export interface YahooReads extends MatchupReads {
  /** Every team's roster in the league today (yours included), with positions, slots and injuries. 1 Yahoo call. */
  allRosters(leagueKey: string): Promise<{ team_key: string; team_name: string; players: YahooPlayer[] }[]>;
  /** The league's standings as Yahoo sends them (parsed), for linkedStandings and rotoTotals. 1 Yahoo call. */
  standings(leagueKey: string): Promise<AnyObj>;
  /** The league's raw settings (parsed), for scoredCategories. 1 Yahoo call. */
  settings(leagueKey: string): Promise<AnyObj>;
}
export function readsFor(y: Getter): YahooReads {
  return {
    matchup: (t: string, week?: number) => TOOLS.find((x) => x.name === "yahoo_matchup")!.run({ team_key: t, games_played: true, ...(week ? { week } : {}) }, y) as Promise<AnyObj>,
    roster: (t: string, date?: string) => roster(y, t, date),
    rosters: (keys: string[], date: string) => teamsRoster(y, keys, date),
    league: async (leagueKey: string, t: string) => { const l = await leagueOf(y, leagueKey, t); return { league: l.linked.league as AnyObj, notes: l.linked.notes, weekly_add_limit: l.linked.card.weekly_add_limit, card: l.linked.card as AnyObj }; },
    freeAgents: (leagueKey: string, sorts: string[]) => freeAgentLists(y, leagueKey, sorts, "last7", "FA"),
    allRosters: (leagueKey: string) => allRosters(y, leagueKey),
    standings: (leagueKey: string) => y.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/standings`),
    settings: (leagueKey: string) => y.get<AnyObj>(`/league/${assertLeagueKey(leagueKey)}/settings`),
  };
}

/** ANA-152: how long yahoo_finish_sign_in waits for the hand-off. */
let WAIT_MS = 120_000;
export const setSignInWait = (ms: number) => { WAIT_MS = ms; };
const finishWithSite = (_site: string, tokens: Parameters<typeof saveSignIn>[0]) => saveSignIn(tokens, "site");

export const TOOLS: Tool[] = [
  {
    name: "yahoo_connection",
    description: "Whether the Yahoo connector is set up and signed in. No Yahoo call. Start here.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      const site = brokerBase();
      const sign = loadSignIn();
      const route = keys ? `your own Yahoo app (${keys.source})` : site ? "Yahoo sign-in through the League History site" : null;
      return {
        route: route ?? "none: no Yahoo app keys and the sign-in site is turned off",
        signed_in: Boolean(sign),
        next: !route ? "Fall back to reading Yahoo pages (reading-a-league.md)." : !sign ? "Call yahoo_sign_in." : "Call yahoo_my_teams.",
      };
    },
  },
  {
    name: "yahoo_sign_in",
    description: "Step 1 of a one-time Yahoo sign-in: returns a link. The user opens it, signs in to Yahoo and approves read-only Fantasy Sports access. With `connects_by_itself` true the sign-in then finishes on its own (the page hands it back to this computer): call yahoo_finish_sign_in with no code, which waits for it. Otherwise, or if the user pastes a code anyway, call yahoo_finish_sign_in with the code.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      if (keys) return {
        url: buildAuthorizeUrl({ clientId: keys.clientId, redirectUri: REDIRECT, state: "fantasy-analyst" }),
        tell_user: "Open this link, sign in to Yahoo, approve read-only Fantasy Sports access, and paste the code Yahoo shows here.",
      };
      const site = brokerBase();
      if (!site) throw new Error("No Yahoo sign-in route (no app keys, and the sign-in site is turned off): read Yahoo pages instead.");
      // ANA-152: on the user's own computer the site hands the code straight back to a one-time local listener.
      const lb = await startLoopback(async (code) => { finishWithSite(site, await freshViaBroker(site, await brokerExchange(site, code))); });
      if (lb) return {
        url: withHandoff(brokerStartUrl(site), lb), connects_by_itself: true,
        tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. It connects by itself: come back here when the page says Yahoo is connected. If it shows a code instead, paste the code here. The site only swaps the code for your sign-in and keeps nothing.",
      };
      return {
        url: brokerStartUrl(site), connects_by_itself: false,
        tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. The page then shows a code: paste it here. The site only swaps the code for your sign-in and keeps nothing.",
      };
    },
  },
  {
    name: "yahoo_finish_sign_in",
    description: "Step 2 of the Yahoo sign-in: exchanges the code the user pasted for a sign-in kept on this computer only (~/.fantasy-analyst, private to the user), then lists the user's NBA teams. With no code, waits (up to 2 minutes) for the sign-in to connect by itself after yahoo_sign_in returned connects_by_itself.",
    inputSchema: obj({ code: s("string", "The code Yahoo showed after approval. Leave out to wait for the sign-in to connect by itself.") }),
    yahoo: false,
    async run(args) {
      const raw = args.code === undefined || args.code === null ? "" : String(args.code).trim();
      if (!raw) {
        // ANA-152: the hand-off from the sign-in page.
        const lb = pendingLoopback();
        if (!lb) throw new Error("No sign-in is waiting: call yahoo_sign_in first, or pass the code the page showed.");
        let timer: ReturnType<typeof setTimeout> | undefined;
        const waited = await Promise.race([
          lb.done.then(() => "done" as const),
          new Promise<"timeout">((ok) => { timer = setTimeout(() => ok("timeout"), WAIT_MS); }),
        ]).finally(() => clearTimeout(timer));
        if (waited === "timeout") return { signed_in: false, waiting: true, tell_user: "Not connected yet. Finish the Yahoo page (sign in, Agree); if it shows a code, paste it here." };
        const saved = loadSignIn();
        if (!saved) throw new Error("The sign-in did not save. Start again.");
        const client = new YahooClient({ tokens: saved.tokens, clientId: "site", clientSecret: "" });
        return { signed_in: true, teams: await myTeams(client) };
      }
      const code = raw;
      if (!/^[A-Za-z0-9._~-]{4,200}$/.test(code)) throw new Error("That does not look like a Yahoo code: paste exactly what Yahoo showed.");
      const keys = appKeys();
      const site = keys ? null : brokerBase();
      if (!keys && !site) throw new Error("No Yahoo sign-in route.");
      const tokens = keys
        ? await exchangeCode({ clientId: keys.clientId, clientSecret: keys.clientSecret, redirectUri: REDIRECT, code })
        : await freshViaBroker(site!, await brokerExchange(site!, code));
      saveSignIn(tokens, keys ? "app" : "site");
      // ANA-156: a paste while the hand-off is still waiting: the wait ends as signed in, not expired.
      pendingLoopback()?.close(true);
      const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
      return { signed_in: true, teams: await myTeams(client) };
    },
  },
  {
    name: "yahoo_sign_out",
    description: "Deletes the Yahoo sign-in and the saved status-alert state from this computer.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      return { removed: signOut().length > 0 };
    },
  },
  {
    name: "yahoo_my_teams",
    description: "The signed-in user's Yahoo NBA teams this season: league key, league name, team key, team name, number of teams, format. 2 Yahoo calls.",
    inputSchema: obj({}),
    yahoo: true,
    async run(_a, y) {
      return { teams: await myTeams(y) };
    },
  },
  {
    name: "yahoo_league",
    description: "A league's settings, ready for every analyze.mjs request's `league` (teams, roster_spots, slots, il_slots, format, categories or scoring, matchup_periods, season_end, playoffs, trade_review, lineup_lock) plus the rest of the league card. Pass the user's team_key so two-week periods come from this league's own schedule. Read it live each session instead of saving it. 3 Yahoo calls (2 without team_key).",
    inputSchema: obj({ league_key: LEAGUE, team_key: TEAM }, ["league_key"]),
    yahoo: true,
    async run(a, y) {
      return (await leagueOf(y, String(a.league_key), a.team_key ? String(a.team_key) : undefined)).linked;
    },
  },
  {
    name: "yahoo_roster",
    description: "One team's roster for a date (default today): each player with positions, IL slot as status \"IL\", the injury tag (Yahoo O -> OUT; Q, GTD, DTD and unknown codes are questionable), Yahoo's own status words and body part, and a news flag. with_ranks adds Yahoo's season rank and % rostered (for trades; 1 more call per 25 players). Use for the user's team, a trade partner or an opponent.",
    inputSchema: obj({ team_key: TEAM, date: s("string", "YYYY-MM-DD; default today."), with_ranks: s("boolean", "Add rank and pct_rostered (trades).") }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = String(a.team_key);
      const r = await roster(y, teamKey, a.date);
      const players = a.with_ranks ? await withRanks(y, leagueKeyOf(teamKey), r.players) : r.players;
      const notes = players.length ? healthyInIl(players) : [EMPTY_ROSTER];
      return { team_key: r.team_key, team_name: r.team_name, roster: players.map((p) => toPlayerRef(p, { ranks: Boolean(a.with_ranks) })), notes };
    },
  },
  {
    name: "yahoo_league_rosters",
    description: "Every other team's roster in the league in one call, as the team check's `league_rosters` (team name, player names with positions, IL, injury tag; no stats). Players keep their positions and slot, so a team read here can be an opponent without losing them. Also lists the team keys, for reading one team with yahoo_roster.",
    inputSchema: obj({ league_key: LEAGUE, my_team_key: TEAM }, ["league_key", "my_team_key"]),
    yahoo: true,
    async run(a, y) {
      const all = await allRosters(y, String(a.league_key));
      return { league_rosters: toLeagueRosters(all, String(a.my_team_key)), teams: all.map((t) => ({ team_key: t.team_key, team: t.team_name, players: t.players.length })) };
    },
  },
  {
    name: "yahoo_matchup",
    description: "The user's matchup for a week (default the current one): opponent name and roster, week_start, period_end (two-week periods), and the live score banked so far for both sides as `matchup.so_far.you` / `.opponent` (made and attempted shots when Yahoo sends them). When today's games already have stats, also `so_far_before_today` (the score without today): use it, with games_left counted from today, unless every game today is final (games-left.mjs prints `today.state`). games_left still comes from skills/matchup/scripts/games-left.mjs. `games`: live and remaining games and Yahoo's completed count, which includes starters who sat out; with games_played true also the games actually played and each stat per game played (2 more calls per day so far). For a win chance use yahoo_analyze_matchup instead. 2 Yahoo calls (4 during a game day).",
    inputSchema: obj({ team_key: TEAM, week: s("integer", "Matchup week number; default the current week."), games_played: s("boolean", "true: count the games actually played (per-game questions).") }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const week = Number.isInteger(a.week) && a.week > 0 ? Number(a.week) : undefined;
      const path = week ? `/league/${leagueKeyOf(teamKey)}/scoreboard;week=${week}` : `/league/${leagueKeyOf(teamKey)}/scoreboard`;
      const m = linkedMatchup(await y.get<AnyObj>(path), teamKey, week);
      if (!m) return { found: false, note: "No matchup for this team that week (a bye, or the playoffs are over)." };
      const opp = m.opponent_team_key ? await roster(y, m.opponent_team_key) : null;
      const notes: string[] = [...m.notes];
      // Issue #140: Yahoo's live score includes games being played now. With today's stats apart, the matchup can count today's
      // games in full once (from games-left.mjs) instead of their banked part plus all of them again.
      const today = easternToday();
      let beforeToday: { you: Record<string, number>; opponent: Record<string, number> } | undefined;
      if (m.so_far && m.status === "midevent" && m.opponent_team_key && m.week_start && m.period_end && m.week_start <= today && today <= m.period_end) {
        const tYou = dayStats(await y.get<AnyObj>(`/team/${teamKey}/stats;type=date;date=${today}`));
        const tOpp = dayStats(await y.get<AnyObj>(`/team/${assertTeamKey(m.opponent_team_key)}/stats;type=date;date=${today}`));
        if (playedAny(tYou) || playedAny(tOpp)) {
          const a = withoutToday(m.so_far.you, tYou), b = withoutToday(m.so_far.opponent, tOpp);
          beforeToday = { you: a.stats, opponent: b.stats };
          notes.push(todayNote(today));
          const lost = [...new Set([...a.lost, ...b.lost])];
          if (lost.length) notes.push(`Yahoo sent only ${lost.join(", ")} (no made/attempted), so so_far_before_today leaves ${lost.length === 1 ? "it" : "them"} out.`);
        }
      }
      if (opp && opp.players.length === 0 && !m.so_far) notes.push(`${EMPTY_ROSTER} The matchup has no stats yet.`);
      if (m.so_far && m.so_far.you.fgm === undefined && m.so_far.you.fg_pct !== undefined) notes.push("Yahoo sent shooting percentages only: the live score is estimated.");
      else if (!m.so_far && m.status !== "preevent") notes.push("Yahoo sent no live stats for this matchup.");
      const played = a.games_played && m.so_far && m.opponent_team_key && m.week_start && m.period_end
        ? await readPlayed(y, teamKey, m.opponent_team_key, m.week_start, today < m.period_end ? today : m.period_end) : null;
      return {
        found: true, week: m.week, week_start: m.week_start, period_end: m.period_end, status: m.status, today, games: gamesBlock(m.games, played, m.so_far),
        opponent_name: m.opponent_name, opponent_team_key: m.opponent_team_key, opponent: opp ? opp.players.map((p) => toPlayerRef(p)) : null,
        so_far: m.so_far, ...(beforeToday ? { so_far_before_today: beforeToday } : {}), notes,
      };
    },
  },
  {
    name: "yahoo_analyze_matchup",
    description: "The whole matchup analysis in one call, done in code (issue #168): reads both rosters with positions, each side's real set lineup for every day left, the live score, the games played and the games left from Yahoo and the NBA schedule, runs the calculator, and returns its result. `games`: for each side the games actually played, Yahoo's own count (`yahoo_completed`, which includes starters who sat out), live and remaining, and each stat per game played. Use it for any Yahoo matchup question instead of reading rosters and retyping them into analyze.mjs. `plays` answers the OUT-players question (`analysis.matchup.out_players`); `scenarios`, `lineup` and `availability` are what only the user knows. With `cards` true the drawn cards come back as HTML in `cards_html`: show each exactly as written. A finished matchup returns `final` (the categories won and lost) and the totals. A player with no position stops the run and is named. Coming days not set on Yahoo yet are named in `notes` and use the best lineup. Takes 15 to 45 seconds (1 Yahoo call a second).",
    inputSchema: obj({
      team_key: TEAM, week: s("integer", "Matchup week number; default the current week."),
      scenarios: s("array", "The user's assumptions, e.g. [{\"name\":\"Player\",\"returns\":\"2026-12-18\"}, {\"side\":\"opponent\",\"name\":\"Player\",\"out_until\":\"2026-12-17\"}].", { items: { type: "object" } }),
      lineup: s("array", "Names of the starters the user sets, when different from the lineup on Yahoo.", { items: { type: "string" } }),
      availability: s("object", "{exclude:[names], doubtful:[names]} from what the user says."),
      plays: s("array", "[{name, plays:true|false}] for each OUT player not in an IL slot, after asking the user.", { items: { type: "object" } }),
      return_dates: s("array", "[{name, side?: \"you\"|\"opponent\", return_date: \"YYYY-MM-DD\"}] when the user says when a player is back. Otherwise an OUT player with no date takes ESPN's published return date from the data file when ESPN has one (output `espn_return_dates`; say \"ESPN return date\").", { items: { type: "object" } }),
      start: s("array", "Daily leagues: players to start, [{name, days: [\"YYYY-MM-DD\"]}].", { items: { type: "object" } }),
      bench: s("array", "Daily leagues: players to sit, same shape.", { items: { type: "object" } }),
      streaming: s("boolean", "true: also read the free agents in the categories still open and rank streaming pickups, with the adds left this week."),
      targets: s("array", "Streaming: categories the user is going for.", { items: { type: "string" } }),
      keep: s("array", "Streaming: players never to drop.", { items: { type: "string" } }),
      cards: s("boolean", "true when the chat can draw visuals: also returns the cards as HTML in cards_html."),
      weeks: s("integer", "Simulated weeks (default 10000)."),
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const reads = readsFor(y);
      const side = (p: AnyObj) => (p.side === "you" || p.side === "opponent" ? { side: p.side as "you" | "opponent" } : {});
      return analyzeYahooMatchup({
        team_key: teamKey, league_key: leagueKeyOf(teamKey), ...(Number.isInteger(a.week) ? { week: Number(a.week) } : {}),
        ...(Array.isArray(a.scenarios) ? { scenarios: a.scenarios } : {}), ...(Array.isArray(a.lineup) ? { lineup: a.lineup.map(String) } : {}),
        ...(a.availability && typeof a.availability === "object" ? { availability: a.availability } : {}),
        ...(Array.isArray(a.plays) ? { plays: a.plays.map((p: AnyObj) => ({ name: String(p.name), ...side(p), plays: Boolean(p.plays) })) } : {}),
        ...(Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p: AnyObj) => {
          if (!ymd(p.return_date)) throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), ...side(p), return_date: String(p.return_date) };
        }) } : {}),
        ...(a.cards === true ? { cards: true } : {}), ...(a.streaming === true ? { streaming: true } : {}),
        ...(Array.isArray(a.start) ? { start: a.start } : {}), ...(Array.isArray(a.bench) ? { bench: a.bench } : {}),
        ...(Array.isArray(a.targets) ? { targets: a.targets.map(String) } : {}), ...(Array.isArray(a.keep) ? { keep: a.keep.map(String) } : {}),
        ...(Number.isInteger(a.weeks) ? { weeks: Number(a.weeks) } : {}),
      }, { reads, ...runDeps() });
    },
  },
  {
    name: "yahoo_analyze_trade",
    description: "The whole trade analysis in one call, done in code (issue #174): reads every roster in the league with positions, IL and injury tags, Yahoo's rank and % rostered for both sides (and in a roto league the standings), finds the other team, builds the calculator's request and runs it. Use it for any Yahoo trade question instead of reading rosters and retyping them into analyze.mjs. Pass only what the user says: `give` and `get` as they named the players (the other team is the one that has every `get` player, or name it in `partner`), `search` true with `partner` for trade ideas (`give` / `get` then name players every offer must include; `max_players` for packages), a stated `punt`, `return_dates`. A name that matches no single player comes back unscored as `trade.unresolved`: ask which player. With `cards` true the trade card comes back as HTML in `cards_html.trade`: show it exactly as written. Takes 5 to 60 seconds.",
    inputSchema: obj({
      team_key: TEAM,
      partner: s("string", "The other team: its name as Yahoo shows it, or its team key. Needed for a search; for an evaluation, found from the get players when left out."),
      give: s("array", "Players the user gives, as they named them.", { items: { type: "string" } }),
      get: s("array", "Players the user gets, as they named them.", { items: { type: "string" } }),
      search: s("boolean", "true: search offers with the partner (give / get then mean players every offer must include)."),
      max_players: s("integer", "Search: the most players a side may have (1 to 3, default 1)."),
      top: s("integer", "Search: how many offers (default 5)."),
      punt: s("array", "Only categories the user has stated they punt.", { items: { type: "string" } }),
      include_low_confidence: s("boolean", "Search: also offer swaps bringing a player with few games this season (only when the user asks)."),
      horizon: s("string", "\"weeks\" only when the user asks about the next few weeks alone; default the rest of the season.", { enum: ["season", "weeks"] }),
      horizon_weeks: s("integer", "Near-term weeks shown beside the rest of the season (default 2, at most 4)."),
      return_dates: s("array", "[{name, return_date: \"YYYY-MM-DD\"}] when the user says when a player is back. Otherwise an OUT player with no date takes ESPN's published return date from the data file when ESPN has one (output `espn_return_dates`; say \"ESPN return date\").", { items: { type: "object" } }),
      cards: s("boolean", "true when the chat can draw visuals: also returns the trade card as HTML in cards_html."),
      weeks: s("integer", "Simulated weeks per score (default 6000)."),
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const leagueKey = leagueKeyOf(teamKey);
      const strs = (x: unknown) => (Array.isArray(x) ? x.map(String) : undefined);
      const int = (x: unknown) => (Number.isInteger(x) && Number(x) > 0 ? Number(x) : undefined);
      const base = readsFor(y);
      const reads = {
        league: base.league, allRosters: base.allRosters,
        withRanks: (lk: string, players: YahooPlayer[]) => withRanks(y, lk, players),
        rotoTotals: async (lk: string) => rotoTotals(await base.standings(lk), scoredCategories(await base.settings(lk))),
      };
      const { schedule: _s, ...deps } = runDeps();
      return analyzeYahooTrade({
        team_key: teamKey, league_key: leagueKey,
        ...(typeof a.partner === "string" && a.partner.trim() ? { partner: a.partner.trim() } : {}),
        ...(strs(a.give) ? { give: strs(a.give) } : {}), ...(strs(a.get) ? { get: strs(a.get) } : {}),
        ...(a.search === true ? { search: true } : {}), ...(int(a.max_players) ? { max_players: int(a.max_players) } : {}), ...(int(a.top) ? { top: int(a.top) } : {}),
        ...(strs(a.punt) ? { punt: strs(a.punt) } : {}), ...(a.include_low_confidence === true ? { include_low_confidence: true } : {}),
        ...(a.horizon === "weeks" || a.horizon === "season" ? { horizon: a.horizon } : {}), ...(int(a.horizon_weeks) ? { horizon_weeks: int(a.horizon_weeks) } : {}),
        ...(Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p: AnyObj) => {
          if (!ymd(p.return_date)) throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), return_date: String(p.return_date) };
        }) } : {}),
        ...(a.cards === true ? { cards: true } : {}), ...(int(a.weeks) ? { weeks: int(a.weeks) } : {}),
      }, { reads, ...deps });
    },
  },
  {
    name: "yahoo_team_check",
    description: "The whole team check in one call, done in code (issue #172): reads the league's settings and every team's roster from Yahoo (yours with positions, IL slots and injury tags; in a roto league also every team's season totals from the standings), builds the calculator's request, runs it and returns a trimmed result in `analysis` (percentiles in `ranking` and `percentile_basis`, the week win chance in `matchup`, the rank among the leaguemates in `league_rank`; roto: `team_check`). Use it for any Yahoo team check instead of reading rosters and retyping them into analyze.mjs. `punt` and `return_dates` are what only the user says. With `cards` true the team-check card (and in roto the standings card) come back as HTML in `cards_html`: show each exactly as written. A player with no position stops the run and is named. About 5 Yahoo calls (7 in roto), 5 to 15 seconds.",
    inputSchema: obj({
      team_key: TEAM,
      punt: s("array", "Categories the user says they punt (their own choice; never suggest one).", { items: { type: "string" } }),
      return_dates: s("array", "[{name, return_date: \"YYYY-MM-DD\"}] when the user says when one of their players is back. Otherwise an OUT player with no date takes ESPN's published return date from the data file when ESPN has one (output `espn_return_dates`; say \"ESPN return date\").", { items: { type: "object" } }),
      league_rank: s("boolean", "false: skip the leaguemates' rosters (no rank in the league). Default true."),
      cards: s("boolean", "true when the chat can draw visuals: also returns the cards as HTML in cards_html."),
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      return analyzeYahooTeamCheck({
        team_key: teamKey, league_key: leagueKeyOf(teamKey),
        ...(Array.isArray(a.punt) && a.punt.length ? { punt: a.punt.map(String) } : {}),
        ...(Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p: AnyObj) => {
          if (!ymd(p.return_date)) throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), return_date: String(p.return_date) };
        }) } : {}),
        ...(a.league_rank === false ? { league_rank: false } : {}), ...(a.cards === true ? { cards: true } : {}),
      }, { reads: readsFor(y), ...runDeps() });
    },
  },
  {
    name: "yahoo_analyze_waiver",
    description: "The whole waiver check in one call, done in code (issue #173): reads your roster with positions, this week's matchup (live score, real opponent, set lineups) and the free-agent lists itself, sorted by the categories still open in the matchup (every category without one; the top scoring stats in a points league) plus Yahoo's rank, works out the adds left this week, runs the calculator, and returns the ranked pickups with their best drop. Use it for any Yahoo pickup, drop or streaming-spot question instead of reading lists and retyping them into analyze.mjs. Pass only what the user says: `targets`, a stated `punt`, players they are thinking of adding (`consider`, looked up on Yahoo by name), `availability`. Roto leagues read every team's totals and roster too. With `cards` true the waiver and streaming cards come back as HTML in `cards_html`: show each exactly as written. A player with no position stops the run and is named; a name Yahoo cannot pin to one player stops it with the choices. Screens every candidate on a short run and measures the best 30 in full, so it usually takes 30 to 50 seconds; `read.seconds` says how long reading and the calculator took.",
    inputSchema: obj({
      team_key: TEAM,
      targets: s("array", "Categories the user says they are going for.", { items: { type: "string" } }),
      punt: s("array", "Categories the user has STATED they punt (never suggest one).", { items: { type: "string" } }),
      consider: s("array", `Players the user is thinking of adding, by name (at most ${MAX_CONSIDER}).`, { items: { type: "string" }, maxItems: MAX_CONSIDER }),
      availability: s("object", "{exclude:[names], doubtful:[names]} from what the user says."),
      window: s("string", "What the free-agent lists are sorted over: last7 (default, the 7 days through yesterday), last30 or season.", { enum: ["last7", "last30", "season"] }),
      horizon_weeks: s("integer", "Weeks the moves are scored over, this week first (default 2, at most 4)."),
      rank_by: s("string", "\"this_matchup\" when the user asks about this matchup only.", { enum: ["horizon", "this_matchup"] }),
      top: s("integer", "How many moves to return (default 8)."),
      cards: s("boolean", "true when the chat can draw visuals: also returns the cards as HTML in cards_html."),
      weeks: s("integer", "Simulated weeks (default 10000)."),
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const leagueKey = leagueKeyOf(teamKey);
      const window: Window = a.window in WINDOWS ? a.window : "last7";
      const base = readsFor(y);
      const reads: WaiverReads = {
        ...base,
        // Only the adds used are needed from the matchup: not the games played (2 calls a day).
        matchup: (t: string, week?: number) => TOOLS.find((x) => x.name === "yahoo_matchup")!.run({ team_key: t, ...(week ? { week } : {}) }, y) as Promise<AnyObj>,
        // Waivers include players on waivers (a claim is a move); the streaming plan reads free agents only.
        freeAgents: (lk: string, sorts: string[]) => freeAgentLists(y, lk, sorts, window, "A"),
        rotoTotals: async (lk: string) => rotoTotals(await base.standings(lk), scoredCategories(await base.settings(lk))),
        search: async (lk: string, name: string) => {
          const found = await searchPlayers(y, lk, name);
          return (found ?? []).slice(0, 5).map((p) => {
            const r = toPlayerRef(p);
            return { name: p.name, ...(r.positions ? { positions: r.positions } : {}), ...(r.injury ? { injury: r.injury } : {}), ...(p.ownership === "waivers" ? { on_waivers: true } : {}),
              owner: p.ownership === "team" ? (p.owner_team_key ?? "team") : null };
          });
        },
      };
      const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
      return analyzeYahooWaiver({
        team_key: teamKey, league_key: leagueKey, window,
        ...(list(a.targets) ? { targets: list(a.targets) } : {}), ...(list(a.punt) ? { punt: list(a.punt) } : {}),
        ...(list(a.consider) ? { consider: list(a.consider) } : {}),
        ...(a.availability && typeof a.availability === "object" ? { availability: a.availability } : {}),
        ...(Number.isInteger(a.horizon_weeks) ? { horizon_weeks: Number(a.horizon_weeks) } : {}),
        ...(a.rank_by === "this_matchup" || a.rank_by === "horizon" ? { rank_by: a.rank_by } : {}),
        ...(Number.isInteger(a.top) ? { top: Number(a.top) } : {}), ...(Number.isInteger(a.weeks) ? { weeks: Number(a.weeks) } : {}),
        ...(a.cards === true ? { cards: true } : {}),
      }, { reads, ...runDeps() });
    },
  },
  {
    name: "yahoo_free_agents",
    description: "Available players in the user's league, one list per sort, ready for `waiver.candidate_lists` or `matchup.daily.stream.candidate_lists`. `sorts`: category names as the league names them (each list sorted by that stat over the window) and/or \"yahoo_rank\" (Yahoo's actual rank over the window, the fallback list). Windows (checked live, issue #142): last7 = the 7 days through yesterday, last30 = the 30 days through yesterday (Yahoo's day, Pacific time), not fantasy weeks or calendar months; today's games are never in them. 25 players per list, 1 Yahoo call per list. Each player has positions, injury tag, rank, pct_rostered and whether he is on waivers.",
    inputSchema: obj({
      league_key: LEAGUE,
      sorts: s("array", "Category names and/or \"yahoo_rank\".", { items: { type: "string" }, maxItems: 10 }),
      window: s("string", "last7 (default: the 7 days through yesterday), last30 (30 days through yesterday) or season.", { enum: ["last7", "last30", "season"] }),
      free_agents_only: s("boolean", "true: free agents only, no players on waivers (streaming)."),
    }, ["league_key", "sorts"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const window: Window = a.window in WINDOWS ? a.window : "last7";
      const status = a.free_agents_only ? "FA" : "A";
      const { lists, notes } = await freeAgentLists(y, leagueKey, (Array.isArray(a.sorts) ? a.sorts : []).slice(0, 10).map(String), window, status);
      return { candidate_lists: lists, notes };
    },
  },
  {
    name: "yahoo_players",
    description: "Look up players by name in the league's context: Yahoo status and body part, news flag, season rank, % rostered and who has him (free agent, waivers, or which team). Up to 10 names, 1 Yahoo call each.",
    inputSchema: obj({ league_key: LEAGUE, names: s("array", "Player names.", { items: { type: "string" }, maxItems: 10 }) }, ["league_key", "names"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const out: AnyObj[] = [];
      for (const name of (Array.isArray(a.names) ? a.names : []).slice(0, 10).map(String)) {
        const found = await searchPlayers(y, leagueKey, name);
        if (!found) continue;
        out.push({ query: name, matches: found.slice(0, 5).map((p) => ({ ...toPlayerRef(p, { ranks: true }), owner: p.ownership === "team" ? p.owner_team_key : p.ownership })) });
      }
      return { players: out };
    },
  },
  {
    name: "yahoo_standings",
    description: "League standings: each team's rank and record (outlook `standings`, `record`). In a roto league also each team's season totals by category, ready for `league.standings` (add rosters from yahoo_league_rosters and mark your team me: true). 1 Yahoo call (2 in roto).",
    inputSchema: obj({ league_key: LEAGUE }, ["league_key"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const parsed = await y.get<AnyObj>(`/league/${leagueKey}/standings`);
      const scoring = String(parsed?.fantasy_content?.league?.scoring_type ?? "");
      const out: AnyObj = { standings: linkedStandings(parsed) };
      if (notStarted(out.standings)) out.notes = [NOT_STARTED];
      if (formatOf(scoring) === "roto") {
        const settings = await y.get<AnyObj>(`/league/${leagueKey}/settings`);
        out.roto_totals = rotoTotals(parsed, scoredCategories(settings));
      }
      return out;
    },
  },
  {
    name: "yahoo_analyze_outlook",
    description: "The whole season outlook in one call, done in code (issue #175): reads the user's record, every team's record, the remaining regular-season matchups with each opponent's roster (positions kept), the playoffs, the live score of the week under way and the NBA schedule, runs the calculator, and returns `outlook` (projected wins, playoff, seed, bye and title chances, each remaining week's win chance). Use it for any Yahoo playoff or outlook question instead of yahoo_outlook plus analyze.mjs. `move` compares a change by names only (add/drop or give/get): every player is read from Yahoo. `return_dates` are what the user says about a player's return. With `cards` true the outlook card comes back as HTML in `cards_html.outlook`: show it exactly as written. A league not started, with no playoffs or with the regular season over returns `analyzed: false` and a plain `note`. A player with no position stops the run and is named. Takes 20 to 90 seconds.",
    inputSchema: obj({
      team_key: TEAM,
      move: s("object", "A change to compare, names only: {add, drop} or {give: [names], get: [names]}.", { properties: { add: { type: "string" }, drop: { type: "string" }, give: { type: "array", items: { type: "string" } }, get: { type: "array", items: { type: "string" } } }, additionalProperties: false }),
      return_dates: s("array", "[{name, return_date: \"YYYY-MM-DD\"}] when the user says when one of their players (or one the move brings in) is back.", { items: { type: "object" } }),
      cards: s("boolean", "true when the chat can draw visuals: also returns the outlook card as HTML in cards_html.outlook."),
      weeks: s("integer", "Simulated weeks per remaining week (default 2000)."),
      runs: s("integer", "Simulated seasons (default 5000)."),
    }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const shared = readsFor(y);
      const reads = {
        league: async (leagueKey: string, t: string) => {
          const sched = await y.get<AnyObj>(`/team/${assertTeamKey(t)}/matchups`);
          const { linked } = await leagueOf(y, leagueKey, t, sched);
          return { league: linked.league as AnyObj, notes: linked.notes, playoffs: { teams: linked.card.playoffs.teams, first_week: linked.card.playoffs.first_week }, remaining: remainingMatchups(sched, t, linked.card.playoffs.start_week) };
        },
        standings: async (leagueKey: string) => linkedStandings(await shared.standings(leagueKey)),
        rosters: shared.allRosters,
        // Only the live score: games played are not needed here, so not the 2 extra calls a day that the matchup's read makes.
        matchup: (t: string) => TOOLS.find((x) => x.name === "yahoo_matchup")!.run({ team_key: t }, y) as Promise<AnyObj>,
        search: async (leagueKey: string, name: string) => (await searchPlayers(y, leagueKey, name)) ?? [],
      };
      const names = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
      const mv = a.move && typeof a.move === "object" ? a.move as AnyObj : undefined;
      return analyzeYahooOutlook({
        team_key: teamKey, league_key: leagueKeyOf(teamKey),
        ...(mv ? { move: { ...(mv.add ? { add: String(mv.add) } : {}), ...(mv.drop ? { drop: String(mv.drop) } : {}), ...(names(mv.give) ? { give: names(mv.give) } : {}), ...(names(mv.get) ? { get: names(mv.get) } : {}) } } : {}),
        ...(Array.isArray(a.return_dates) ? { return_dates: a.return_dates.map((p: AnyObj) => {
          if (!ymd(p.return_date)) throw new AnalysisError(`return_dates: "${String(p.return_date)}" is not a date (YYYY-MM-DD).`);
          return { name: String(p.name), return_date: String(p.return_date) };
        }) } : {}),
        ...(a.cards === true ? { cards: true } : {}),
        ...(Number.isInteger(a.weeks) ? { weeks: Number(a.weeks) } : {}), ...(Number.isInteger(a.runs) ? { runs: Number(a.runs) } : {}),
      }, { reads, ...runDeps() });
    },
  },
  {
    name: "yahoo_outlook",
    description: "What the outlook reads, as raw lists, for a request built by hand (pasted or checked by the user): the user's record, every other team's record, the remaining regular-season matchups with each opponent's name and roster, and the playoffs. For the outlook itself use yahoo_analyze_outlook instead. 5 Yahoo calls.",
    inputSchema: obj({ team_key: TEAM }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const leagueKey = leagueKeyOf(teamKey);
      const sched = await y.get<AnyObj>(`/team/${teamKey}/matchups`);
      const { linked } = await leagueOf(y, leagueKey, teamKey, sched);
      const standings = linkedStandings(await y.get<AnyObj>(`/league/${leagueKey}/standings`));
      const remaining = remainingMatchups(sched, teamKey, linked.card.playoffs.start_week);
      const rosters = new Map((await allRosters(y, leagueKey)).map((t) => [t.team_key, t]));
      const me = standings.find((t) => t.team_key === teamKey);
      if (notStarted(standings)) linked.notes.unshift(NOT_STARTED);
      return {
        league: linked.league,
        outlook: {
          record: me ? { wins: me.wins, losses: me.losses, ties: me.ties } : null,
          standings: standings.filter((t) => t.team_key !== teamKey).map((t) => ({ team: t.team, wins: t.wins, losses: t.losses, ties: t.ties })),
          remaining: remaining.map((m) => {
            const r = m.opponent_team_key ? rosters.get(m.opponent_team_key) : undefined;
            return { week_start: m.week_start, ...(m.opponent_name ? { opponent_name: m.opponent_name } : {}), ...(r ? { opponent: r.players.map((p) => toPlayerRef(p)) } : {}) };
          }),
          playoffs: { teams: linked.card.playoffs.teams, first_week: linked.card.playoffs.first_week },
        },
        notes: linked.notes,
      };
    },
  },
  {
    name: "yahoo_status_changes",
    description: "Status alerts for the user's own players: what changed since the last check (a new status such as O or GTD, a player back to healthy, a new Yahoo news flag, players added or dropped). The first check only records. Keeps the user's own players' status codes on this computer for at most 30 days. 1 Yahoo call.",
    inputSchema: obj({ team_key: TEAM }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const r = await roster(y, teamKey);
      // One state per team, so checking several leagues keeps each one's last check (bug found Dec 13).
      const now = new Date().toISOString();
      const file = readStatus<{ teams?: Record<string, StatusState> }>();
      const teams: Record<string, StatusState> = {};
      for (const [k, v] of Object.entries(file?.teams ?? {})) if (Date.parse(now) - Date.parse(v.checked) < 30 * 86400000) teams[k] = v;
      const { changes, state, first_check } = statusChanges(teams[teamKey] ?? null, teamKey, r.players, now);
      teams[teamKey] = state;
      writePrivate(statusPath(), { teams });
      return { first_check, changes, checked: state.checked, ...(r.players.length ? {} : { notes: [EMPTY_ROSTER] }) };
    },
  },
];

/**
 * Live (Dec 16): one free-agent read in a long run came back 401 while the sign-in was fresh, and the same read worked right
 * after. The vendored client retries only 999, 429 and 5xx, so a 401 is tried once more here, a second later.
 */
export function retry401(y: Getter, waitMs = 1000): Getter {
  return {
    async get<T>(path: string): Promise<T> {
      try { return await y.get<T>(path); } catch (e) {
        if (!(e instanceof Error) || !/^Yahoo error 401\b/.test(e.message)) throw e;
        await new Promise((r) => setTimeout(r, waitMs));
        return y.get<T>(path);
      }
    },
  };
}

/** Runs a tool: signs in from the saved sign-in when it reads Yahoo, and keeps a refreshed sign-in. */
export async function runTool(name: string, args: AnyObj, getter?: Getter): Promise<unknown> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  if (!tool.yahoo) return tool.run(args ?? {}, getter as Getter);
  if (getter) return { ...(await tool.run(args ?? {}, getter) as AnyObj), attribution: ATTRIBUTION };
  const keys = appKeys();
  const sign = loadSignIn();
  const site = brokerBase();
  if (!sign) throw new NotSignedIn(keys || site ? "Not signed in to Yahoo: call yahoo_sign_in." : "No Yahoo sign-in route: read Yahoo pages instead (reading-a-league.md).");
  let tokens = sign.tokens;
  const viaSite = sign.via === "site" || !keys;
  if (viaSite) {
    if (!site) throw new NotSignedIn("The Yahoo sign-in site is turned off: read Yahoo pages instead (reading-a-league.md).");
    tokens = await freshViaBroker(site, tokens);
  }
  const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
  try {
    return { ...(await tool.run(args ?? {}, retry401(client)) as AnyObj), attribution: ATTRIBUTION };
  } finally {
    const t = client.getTokens();
    if (t.access_token !== sign.tokens.access_token || t.refresh_token !== sign.tokens.refresh_token) saveSignIn(t, viaSite ? "site" : "app");
  }
}
