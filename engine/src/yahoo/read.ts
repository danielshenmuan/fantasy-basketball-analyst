/**
 * Yahoo-linked mode: the Yahoo reads shared by the connector's tools and its one-call analysis (issue #158). Read-only, nothing cached.
 */
import { categoryCode } from "../anycat";
import { assertLeagueKey, assertTeamKey, parseGameWeeks, parseLeaguePlayers, parseRoster, arr, type YahooPlayer } from "./vendor/reader";
import { linkedLeague, teamPeriods, toPlayerRef } from "./map";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;
export interface Getter { get<T = unknown>(path: string): Promise<T> }

/** Engine category code -> Yahoo NBA stat id, for sorting the free-agent list by a category. */
const SORT_STAT: Record<string, number> = {
  MIN: 2, FGA: 3, FGM: 4, "FG%": 5, FTA: 6, FTM: 7, "FT%": 8, "3PA": 9, "3PM": 10, "3P%": 11, PTS: 12, OREB: 13, DREB: 14, REB: 15,
  AST: 16, STL: 17, BLK: 18, TO: 19, "A/T": 20, PF: 21, DD: 27, TD: 28,
};
export const WINDOWS = { last7: "lastweek", last30: "lastmonth", season: "season" } as const;
export type Window = keyof typeof WINDOWS;

export const ymd = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
/**
 * Issue #141: today in US Eastern time. Yahoo's own "today" turns over on Pacific time (checked live Dec 13: at 1:43 AM ET a
 * roster read with no date came back for the day before), so reads that mean "today" send this date.
 */
export const easternToday = (now = new Date()): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
/** Issue #146: the league's own season's game key ("410" in "410.l.46885"), so a past league reads its own weeks. */
const gameKeyOf = (leagueKey: string) => leagueKey.split(".l.")[0]!;

/** Settings and weeks; with the user's team, two-week periods come from that league's own schedule (1 more call). */
export async function leagueOf(y: Getter, leagueKey: string, teamKey?: string, matchups?: AnyObj) {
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
export async function roster(y: Getter, teamKey: string, date?: string) {
  const path = `/team/${assertTeamKey(teamKey)}/roster`;
  if (ymd(date)) return parseRoster(await y.get<AnyObj>(`${path};date=${date}`));
  try { return parseRoster(await y.get<AnyObj>(`${path};date=${easternToday()}`)); }
  catch { return parseRoster(await y.get<AnyObj>(path)); }
}

/** Issue #158: several teams' rosters for one day, with the lineup each manager has set, in 1 Yahoo call. Team key -> players. */
export async function teamsRoster(y: Getter, teamKeys: string[], date: string): Promise<Map<string, YahooPlayer[]>> {
  const parsed = await y.get<AnyObj>(`/teams;team_keys=${teamKeys.map(assertTeamKey).join(",")}/roster;date=${date}`);
  return new Map(arr<AnyObj>(parsed?.fantasy_content?.teams?.team).map((team) => {
    const r = parseRoster({ fantasy_content: { team } });
    return [r.team_key, r.players] as const;
  }));
}

/** The league's available players, one list per sort (a category, or "yahoo_rank"): 25 players and 1 Yahoo call each. */
export async function freeAgentLists(y: Getter, leagueKey: string, sorts: string[], window: Window, status: "FA" | "A"): Promise<{ lists: AnyObj[]; notes: string[] }> {
  const lists: AnyObj[] = [];
  const notes: string[] = [];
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
    const players = parseLeaguePlayers(await y.get<AnyObj>(
      `/league/${leagueKey}/players;status=${status};sort=${sort};sort_type=${WINDOWS[window]};count=25;out=percent_owned,ranks,ownership`,
    ));
    lists.push({
      by: sort === "AR" ? "yahoo_rank" : by,
      window,
      players: players.map((p) => ({ ...toPlayerRef(p, { ranks: true }), ...(p.ownership === "waivers" ? { on_waivers: true } : {}) })),
    });
  }
  return { lists, notes };
}
