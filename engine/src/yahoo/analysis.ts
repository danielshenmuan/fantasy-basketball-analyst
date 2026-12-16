/**
 * Yahoo-linked mode, one call from Yahoo to the result (issue #158): reads both rosters, the lineups set for each day, the live
 * score and the NBA schedule, builds the request and runs the engine in this process. No roster, position or score passes
 * through the chat model on the way, so none can be dropped or mistyped. The model only sends what the user said (who plays,
 * what-ifs, return dates) and explains the result.
 */
import { fileURLToPath } from "node:url";
import { analyzeLeague, type AnalyzeInput, type PlayerRef, type Scenario } from "../analyze";
import { addDays } from "../availability";
import { renderMatchupCard } from "../card";
import { renderLineupCard } from "../card-lineup";
import { renderStreamingCard } from "../card-streaming";
import { resolvePlayer, type Snapshot } from "../snapshot";
import { loadSnapshot, SNAPSHOT_URL } from "../snapshot-load";
import { markBundled, markStale } from "../stale";
import { arr, assertTeamKey, isIlSlot, leagueKeyOf, type YahooPlayer } from "./vendor/reader";
import { dayStats, gamesPlayed, linkedMatchup, perGame, playedAny, toPlayerRef, withoutToday, type MatchupGames } from "./map";
import { easternToday, freeAgentLists, leagueOf, roster, teamsRoster, type Getter } from "./read";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

/** A problem with the request or the league, not with reading Yahoo: the message is shown as it is. */
export class AnalysisError extends Error {}

export interface NbaDays {
  /** Day -> NBA teams playing. Every day asked for is present (an empty list: no games). */
  days: Record<string, string[]>;
  /** Today's games (issue #140). Absent when today was not asked for. */
  today?: "not_started" | "in_progress" | "final" | "no_games";
}

const FIX: Record<string, string> = { WSH: "WAS", NY: "NYK", GS: "GSW", NO: "NOP", SA: "SAS", UTAH: "UTA" };

/** Which NBA teams play each day, from the public ESPN scoreboard (the same source as games-left.mjs and season-days.mjs). */
async function espnDays(from: string, to: string, today: string): Promise<NbaDays> {
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const out: NbaDays = { days: {} };
  const read = await Promise.all(dates.map(async (date) => {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll("-", "")}`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`NBA schedule HTTP ${r.status}`);
    return [date, arr<AnyObj>(((await r.json()) as AnyObj).events)] as const;
  }));
  for (const [date, events] of read) {
    const teams = events.flatMap((e) => arr<AnyObj>(e.competitions?.[0]?.competitors).map((c) => String(c.team?.abbreviation ?? "")));
    out.days[date] = [...new Set(teams.filter(Boolean).map((t) => FIX[t] ?? t))].sort();
    if (date !== today) continue;
    const st = events.map((e) => e.status?.type?.state);
    out.today = !st.length ? "no_games" : st.every((x) => x === "post") ? "final" : st.every((x) => x === "pre") ? "not_started" : "in_progress";
  }
  return out;
}

/** The plugin's bundled data, from the built connector's folder (skills/analyst/scripts). */
const BUNDLED = fileURLToPath(new URL("../../team-check/data/snapshot.json", import.meta.url));

/** What the analysis reads besides Yahoo. Tests replace it. */
export const sources = {
  snapshot: (): Promise<{ snapshot: Snapshot; bundled: boolean }> => loadSnapshot(SNAPSHOT_URL, BUNDLED),
  nbaDays: espnDays,
};

/** What the user said about one player: never read from Yahoo, so it comes in by name. */
interface Said { name: string; side?: "you" | "opponent"; plays?: boolean; return_date?: string }

/** Puts the user's answers on the rosters as read. A name that is on neither roster stops the run. */
function applySaid(said: Said[], mine: PlayerRef[], theirs: PlayerRef[], snapshot: Snapshot): void {
  const idOf = (n: string) => { const h = resolvePlayer(n, snapshot.players); return h.status === "matched" ? h.player.id : null; };
  for (const x of said) {
    const id = idOf(x.name);
    const hit = [...(x.side === "opponent" ? [] : mine), ...(x.side === "you" ? [] : theirs)]
      .find((p) => p.name.toLowerCase() === x.name.toLowerCase() || (id !== null && idOf(p.name) === id));
    if (!hit) throw new AnalysisError(`players: "${x.name}" is not on ${x.side === "you" ? "your roster" : x.side === "opponent" ? "the opponent's roster" : "either roster"}.`);
    if (x.plays !== undefined) hit.plays = x.plays;
    if (x.return_date !== undefined) hit.return_date = x.return_date;
  }
}

/**
 * Yahoo sends "-/-" for a side that has not taken a shot of that kind yet. When the other side's made/attempted came through,
 * that is 0 of 0, not a missing score: without this the whole live score would be refused.
 */
export function fillUntaken(soFar: { you: Record<string, number>; opponent: Record<string, number> }): typeof soFar {
  const out = { you: { ...soFar.you }, opponent: { ...soFar.opponent } };
  for (const [m, a, pct] of [["fgm", "fga", "fg_pct"], ["ftm", "fta", "ft_pct"]] as const)
    for (const [x, other] of [[out.you, out.opponent], [out.opponent, out.you]] as const)
      if (x[a] === undefined && x[pct] === undefined && other[a] !== undefined) { x[m] = 0; x[a] = 0; }
  return out;
}

const starters = (players: YahooPlayer[]) => players.filter((p) => p.slot && !isIlSlot(p.slot) && !/^(BN|NA)$/i.test(p.slot));

/** Actual games played, day by day: starters with a stat line. 2 Yahoo calls a day. */
export async function readPlayed(y: Getter, you: string, opponent: string, from: string, to: string): Promise<{ you: number; opponent: number }> {
  const out = { you: 0, opponent: 0 };
  for (let d = from; d <= to; d = addDays(d, 1))
    for (const [side, key] of [["you", you], ["opponent", opponent]] as const)
      out[side] += gamesPlayed(await y.get<AnyObj>(`/team/${assertTeamKey(key)}/roster;date=${d}/players/stats;type=date;date=${d}`));
  return out;
}

/** Yahoo's own games count beside the games actually played, and each stat per game played. */
export function gamesBlock(games: { you: MatchupGames | null; opponent: MatchupGames | null }, played: { you: number; opponent: number } | null, soFar: { you: Record<string, number>; opponent: Record<string, number> } | null) {
  const side = (k: "you" | "opponent") => ({
    ...(games[k] ?? {}),
    ...(played ? { played: played[k], ...(soFar && played[k] > 0 ? { per_game_played: perGame(soFar[k], played[k]) } : {}) } : {}),
  });
  return { you: side("you"), opponent: side("opponent") };
}

export async function analyzeMatchup(a: AnyObj, y: Getter): Promise<AnyObj> {
  const teamKey = assertTeamKey(String(a.team_key));
  const leagueKey = leagueKeyOf(teamKey);
  const week = Number.isInteger(a.week) && a.week > 0 ? Number(a.week) : undefined;
  const { linked } = await leagueOf(y, leagueKey, teamKey);
  const league = linked.league;
  if (league.format === "roto") throw new AnalysisError("This is a roto league: it has no weekly matchup. Use the team check instead.");
  const m = linkedMatchup(await y.get<AnyObj>(`/league/${leagueKey}/scoreboard${week ? `;week=${week}` : ""}`), teamKey, week);
  if (!m || !m.opponent_team_key || !m.week_start || !m.period_end) return { found: false, note: "No matchup for this team that week (a bye, or the playoffs are over)." };
  const oppKey = assertTeamKey(m.opponent_team_key);
  const start = m.week_start, end = m.period_end, today = easternToday();
  const under_way = start <= today && today <= end;
  const notes = [...linked.notes, ...m.notes];

  const myTeam = await roster(y, teamKey), oppTeam = await roster(y, oppKey);
  if (!myTeam.players.length || !oppTeam.players.length)
    return { found: true, week: m.week, opponent_name: m.opponent_name, analyzed: false, note: "A roster in this matchup has no players: the league may not have drafted yet, or it is inactive this season." };
  const { snapshot, bundled } = await sources.snapshot();
  const mine: PlayerRef[] = myTeam.players.map((p) => toPlayerRef(p)), theirs: PlayerRef[] = oppTeam.players.map((p) => toPlayerRef(p));
  applySaid(arr<Said>(a.players), mine, theirs, snapshot);

  // The NBA schedule for the period. When it cannot be read, the data file's own schedule is used.
  let nba: NbaDays = { days: {} };
  try { nba = await sources.nbaDays(start, end, today); }
  catch {
    const own = snapshot.schedule?.days;
    if (!own) throw new AnalysisError("The NBA schedule could not be read, and the data file has no day-by-day schedule: try again in a minute.");
    for (let d = start; d <= end; d = addDays(d, 1)) nba.days[d] = own[d] ?? [];
    notes.push("The live NBA schedule could not be read, so the data file's schedule was used.");
  }

  // Issue #140: which live score goes with which games left, so that no game counts twice or is missed.
  let soFar = m.so_far ? fillUntaken(m.so_far) : null, from = under_way ? today : start, live = soFar ? "so_far" : "none";
  if (soFar && under_way) {
    if (nba.today === "final") from = addDays(today, 1);
    else {
      const tYou = dayStats(await y.get<AnyObj>(`/team/${teamKey}/stats;type=date;date=${today}`));
      const tOpp = dayStats(await y.get<AnyObj>(`/team/${oppKey}/stats;type=date;date=${today}`));
      if (playedAny(tYou) || playedAny(tOpp)) {
        const you = withoutToday(soFar.you, tYou), opponent = withoutToday(soFar.opponent, tOpp);
        soFar = { you: you.stats, opponent: opponent.stats };
        live = "so_far_before_today";
        const lost = [...new Set([...you.lost, ...opponent.lost])];
        if (lost.length) notes.push(`Yahoo sent only ${lost.join(", ")} (no made/attempted), so the live score without today leaves ${lost.length === 1 ? "it" : "them"} out.`);
        if (!playedAny(soFar.you) && !playedAny(soFar.opponent)) { soFar = null; live = "none"; }
      }
    }
  }
  const gamesLeft: Record<string, number> = {};
  for (const [d, teams] of Object.entries(nba.days)) if (d >= from && d <= end) for (const t of teams) gamesLeft[t] = (gamesLeft[t] ?? 0) + 1;

  // The lineups both managers have set on Yahoo for each day still counted. Yahoo copies a lineup forward to days nobody has set
  // (checked live Dec 15: about a third of teams show the day before's lineup, others differ every day). A future day that is an
  // exact copy of the day before is therefore not a choice: the best lineup is used, or an idle manager looks far too weak.
  const daily = league.lineup_lock === "daily" && today <= end;
  const setMine: { date: string; starters: string[] }[] = [], setTheirs: typeof setMine = [];
  const known = (players: YahooPlayer[]) => starters(players).map((p) => p.name).filter((n) => resolvePlayer(n, snapshot.players).status === "matched");
  const copied = { you: [] as string[], opponent: [] as string[] };
  if (daily && under_way) {
    const slotsOf = (players: YahooPlayer[]) => starters(players).map((p) => `${p.player_key}:${p.slot}`).sort().join("|");
    const before = { you: slotsOf(myTeam.players), opponent: slotsOf(oppTeam.players) };
    for (let d = from; d <= end; d = addDays(d, 1)) {
      try {
        const both = d === today ? new Map([[teamKey, myTeam.players], [oppKey, oppTeam.players]]) : await teamsRoster(y, [teamKey, oppKey], d);
        for (const [side, key, list] of [["you", teamKey, setMine], ["opponent", oppKey, setTheirs]] as const) {
          const players = both.get(key) ?? [], now = slotsOf(players), same = now === before[side];
          before[side] = now;
          if (!now || !nba.days[d]?.length) continue;
          if (d > today && same) copied[side].push(d);
          else list.push({ date: d, starters: known(players) });
        }
      } catch { notes.push(`Yahoo did not return the lineups set for ${d}: the best lineup is used that day.`); }
    }
  }

  const scenarios = arr<Scenario>(a.scenarios);
  const input: AnalyzeInput = {
    league, roster: mine, team_name: myTeam.team_name, as_of: today, schedule_days: nba.days,
    ...(a.availability ? { availability: a.availability } : {}),
    matchup: {
      opponent: theirs, week_start: start, period_end: end,
      ...(m.opponent_name ? { opponent_name: m.opponent_name } : {}), ...(m.week !== null ? { week_label: `Week ${m.week}` } : {}),
      ...(scenarios.length ? { scenarios } : {}),
      ...(soFar ? { so_far: { ...soFar, games_left: gamesLeft } as unknown as NonNullable<AnalyzeInput["matchup"]>["so_far"] } : {}),
      ...(daily ? { daily: {
        from, ...(setMine.length ? { set_lineup: setMine } : {}), ...(setTheirs.length ? { opponent_set_lineup: setTheirs } : {}),
        ...(arr(a.start).length ? { start: arr(a.start) } : {}), ...(arr(a.bench).length ? { bench: arr(a.bench) } : {}),
      } } : {}),
    },
  };
  const run = () => { try { return analyzeLeague(input, snapshot) as AnyObj; } catch (e) { throw new AnalysisError(e instanceof Error ? e.message : String(e)); } };
  let out = run();

  // Streaming: the free-agent lists are sorted by the categories the first run finds still open (issue #48), then run again.
  if (a.streaming && daily && from <= end) {
    const open = arr<{ category: string; status: string }>(out.matchup?.category_status?.categories).filter((c) => c.status !== "decided").map((c) => c.category);
    const fa = await freeAgentLists(y, leagueKey, [...open.slice(0, 9), "yahoo_rank"], "last7", "FA");
    notes.push(...fa.notes);
    const limit = linked.card.weekly_add_limit, used = m.games.you?.adds_used;
    input.matchup!.daily!.stream = {
      candidate_lists: fa.lists as never,
      ...(limit !== null && used !== undefined ? { adds_left: Math.max(0, limit - used) } : {}),
      ...(arr(a.targets).length ? { targets: arr<string>(a.targets) } : {}), ...(arr(a.keep).length ? { keep: arr<string>(a.keep) } : {}),
    };
    out = run();
  }
  if (bundled) markBundled(out as never, snapshot);
  markStale(out as never, snapshot, today);

  const played = m.so_far ? await readPlayed(y, teamKey, oppKey, start, today < end ? today : end) : null;
  const mo = out.matchup ?? {};
  // Chat apps cap a tool's answer: leave out the team check's blocks, and the card data when the drawn card is sent.
  const { players: _p, team_card: _t, categories: _c, matchup: _m, ...rest } = out;
  const { lineup_card, streaming_card, ...shown } = mo;
  const result = { ...rest, matchup: a.cards ? shown : mo };
  return {
    found: true, analyzed: true, week: m.week, week_start: start, period_end: end, status: m.status, opponent_name: m.opponent_name,
    read: { as_of: today, counted_from: from, today_games: nba.today ?? null, live_score_used: live, 
      // Days whose lineup on Yahoo was used, and days not set yet (a copy of the day before), where the best lineup is used.
      lineup_days: { you: { set: setMine.map((x) => x.date), not_set: copied.you }, opponent: { set: setTheirs.map((x) => x.date), not_set: copied.opponent } } },
    so_far: m.so_far,
    games: gamesBlock(m.games, played, m.so_far),
    notes,
    result,
    ...(a.cards ? { cards_html: {
      ...(mo.card ? { matchup: renderMatchupCard(mo.card) } : {}), ...(lineup_card ? { lineup: renderLineupCard(lineup_card) } : {}),
      ...(streaming_card ? { streaming: renderStreamingCard(streaming_card) } : {}),
    } } : {}),
  };
}
