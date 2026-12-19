/**
 * Issue #168: a Yahoo matchup analysed in code, end to end. Yahoo -> connector -> calculator -> Claude. The model never retypes a
 * roster: this reads both teams (positions, slots, injuries), each side's real set lineup for every day left, the live score and
 * the games left, builds the calculator's request itself and runs it. Claude passes the question and what only the user knows
 * (scenarios, a lineup, who plays), then explains the result.
 */
import type { AnalyzeInput, Scenario } from "../analyze";
import { renderMatchupCard, type MatchupCard } from "../card";
import { renderLineupCard, type LineupCard } from "../card-lineup";
import { renderStreamingCard, type StreamingCard } from "../card-streaming";
import { finalOf } from "../periodover";
import type { ScheduleSource } from "../schedule";
import { resolvePlayer, type Snapshot } from "../snapshot";
import type { YahooPlayer } from "./vendor/reader";
import { isIlSlot } from "./vendor/reader";
import { playedAny, todayNote } from "./map";
import { addDays, AnalysisError, applySaid, daysBetween, fillUntaken, finishOut, refOf, runEngine, type RunDeps } from "./run-common";

export { AnalysisError } from "./run-common";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

/** What the run reads from Yahoo; tools.ts wires these to its own reads. */
export interface MatchupReads {
  /** The matchup as yahoo_matchup returns it (with `opponent_team_key`). */
  matchup(teamKey: string, week?: number): Promise<AnyObj>;
  roster(teamKey: string, date?: string): Promise<{ team_key: string; team_name: string; players: YahooPlayer[] }>;
  /** Several teams' rosters on one day, in 1 Yahoo call. */
  rosters(teamKeys: string[], date: string): Promise<Map<string, YahooPlayer[]>>;
  league(leagueKey: string, teamKey: string): Promise<{ league: AnyObj; notes: string[]; weekly_add_limit?: number | null }>;
  /** Free agents, one list per sort (a category or "yahoo_rank"). */
  /** Issue #214: `windows`, when given, reads every sort over each of them (one list per sort and window). */
  freeAgents(leagueKey: string, sorts: string[], windows?: ("last7" | "last30" | "season")[]): Promise<{ lists: AnyObj[]; notes: string[] }>;
}
export interface MatchupDeps extends RunDeps {
  reads: MatchupReads;
}
export interface MatchupArgs {
  team_key: string; league_key: string; week?: number;
  /** What only the user knows. */
  scenarios?: Scenario[]; lineup?: string[]; availability?: AnalyzeInput["availability"];
  /** The user's answer for each OUT player not in an IL slot (issue #164). */
  plays?: { name: string; side?: "you" | "opponent"; plays: boolean }[];
  /** Dates the user gives for a player's return. */
  return_dates?: { name: string; side?: "you" | "opponent"; return_date: string }[];
  /** Daily leagues: players to start or sit on given days, as `matchup.daily.start` / `.bench`. */
  start?: { name: string; days?: string[] }[]; bench?: { name: string; days?: string[] }[];
  /** Also rank streaming pickups: reads the free agents in the categories still open. */
  streaming?: boolean; targets?: string[]; keep?: string[];
  weeks?: number;
  /** Also return the drawn cards as HTML. */
  cards?: boolean;
}

/** Starters on a day: every player in a lineup slot (not bench, not injured list, not NA). */
const starters = (players: YahooPlayer[]) => players.filter((p) => p.slot && !/^(BN|NA)$/i.test(p.slot) && !isIlSlot(p.slot));
/** Who starts in which slot, to compare one day's lineup with the next. */
const lineupOf = (players: YahooPlayer[]) => starters(players).map((p) => `${p.player_key}:${p.slot}`).sort().join("|");

/** A matchup's request built from Yahoo, ready to run; or, when there is nothing to simulate, the answer itself. */
export type PreparedMatchup =
  | { ready: false; result: AnyObj }
  | {
    ready: true; request: AnalyzeInput; notes: string[]; snapshot: Snapshot; bundled: boolean; m: AnyObj; league: AnyObj;
    weekly_add_limit?: number | null; daily: boolean; from: string; end: string; read: AnyObj;
  };

/**
 * Issue #173: everything up to the calculator, shared by the matchup and the waiver (whose moves get this matchup's number from
 * the same live score, real opponent and daily lineups, #68). Reads Yahoo and the schedule, builds the request; runs nothing.
 */
export async function prepareYahooMatchup(a: MatchupArgs, d: MatchupDeps): Promise<PreparedMatchup> {
  const done = (result: AnyObj): PreparedMatchup => ({ ready: false, result });
  const today = d.today;
  const { league, notes: leagueNotes, weekly_add_limit } = await d.reads.league(a.league_key, a.team_key);
  if (league.format === "roto") throw new AnalysisError("This is a roto league: it has no weekly matchup. Use the team check instead.");
  const m = await d.reads.matchup(a.team_key, a.week);
  if (!m.found) return done(m);
  if (m.so_far) m.so_far = fillUntaken(m.so_far);
  // yahoo_matchup's advice on which live score to use is for requests built by hand: here the score is already chosen.
  const notes: string[] = (m.notes ?? []).filter((n: string) => n !== todayNote(today));
  const oppKey: string | undefined = m.opponent_team_key;
  if (!oppKey) return done({ found: true, note: "Yahoo names no opponent for this matchup, so there is nothing to analyse.", ...m });
  notes.push(...leagueNotes);
  // A finished matchup: the final is the categories won and lost on the score as it stands, with nothing to simulate.
  if (m.period_end && m.period_end < today) return done({ found: true, over: true, week: m.week, week_start: m.week_start, period_end: m.period_end, opponent_name: m.opponent_name,
    ...(m.so_far ? { final: finalOf({ league, roster: [], matchup: { so_far: m.so_far } } as unknown as AnalyzeInput) } : {}), so_far: m.so_far, games: m.games, notes: [...notes, "This matchup period is over: the live score is the final score."] });

  const [me, opp] = [await d.reads.roster(a.team_key), await d.reads.roster(oppKey)];
  if (!me.players.length || !opp.players.length) return done({
    found: true, analyzed: false, week: m.week, opponent_name: m.opponent_name,
    note: `${me.players.length ? "The opponent has" : opp.players.length ? "Your team has" : "Both teams have"} no players on the roster, so there is no matchup to analyse. The league may not have drafted yet, or it is inactive this season.`,
  });

  // Games left, and what to do about today's games (issue #140).
  let from = m.week_start && m.week_start > today ? m.week_start : today;
  const end: string = m.period_end ?? addDays(from, 6);
  const { snapshot, bundled } = await d.snapshot();
  const periodStart = m.week_start && m.week_start < from ? m.week_start : from;
  let gl: Awaited<ReturnType<ScheduleSource["gamesLeft"]>>, scheduleDays: Record<string, string[]>;
  try {
    gl = await d.schedule.gamesLeft(from, end, today);
    if (gl.today?.state === "final") { from = addDays(today, 1); gl = await d.schedule.gamesLeft(from, end, today); }
    scheduleDays = await d.schedule.days(periodStart, end);
  } catch {
    const own = snapshot.schedule?.days;
    if (!own) throw new AnalysisError("The NBA schedule could not be read, and the data file has no day-by-day schedule: try again in a minute.");
    from = m.week_start && m.week_start > today ? m.week_start : today;
    scheduleDays = Object.fromEntries(Object.entries(own).filter(([x]) => x >= periodStart && x <= end));
    const games: Record<string, number> = {};
    for (const [x, teams] of Object.entries(scheduleDays)) if (x >= from) for (const t of teams) games[t] = (games[t] ?? 0) + 1;
    gl = { games };
    notes.push("The live NBA schedule could not be read, so the data file's schedule was used and today's games are counted as still to play.");
  }
  const beforeToday = m.so_far && m.so_far_before_today && gl.today?.state !== "final";
  let soFar = beforeToday ? fillUntaken(m.so_far_before_today) : m.so_far;
  // The first day of the period, with games being played: nothing is banked before today.
  if (beforeToday && !playedAny(soFar.you) && !playedAny(soFar.opponent)) soFar = null;

  // The connector's note on a stat left out of so_far_before_today matters only when that score is the one used.
  if (!beforeToday) for (let i = notes.length - 1; i >= 0; i--) if (notes[i]!.includes("so_far_before_today leaves")) notes.splice(i, 1);

  // The lineup each side has set for every day left. Yahoo shows a day nobody has set as a copy of the day before (checked live
  // Dec 15), so a coming day that is an exact copy is not a set lineup: the best lineup is used for it. Taken as set, an idle
  // copy leaves players with games on the bench (3% instead of 46% in one live league).
  const daily = league.lineup_lock === "daily";
  const setMine: { date: string; starters: string[] }[] = [], setOpp: { date: string; starters: string[] }[] = [];
  const unset = { you: [] as string[], opponent: [] as string[] };
  if (daily && from <= end) {
    const on = async (day: string) => day === today ? new Map([[a.team_key, me.players], [oppKey, opp.players]]) : d.reads.rosters([a.team_key, oppKey], day);
    // Issue #173: every day's read is sent at once (the client still starts at most one a second; the replies overlap).
    const range = daysBetween(from, end);
    const [firstRead, ...dayReads] = await Promise.all([from > today ? on(addDays(from, -1)) : Promise.resolve(null), ...range.map(on)]);
    const byDay = new Map(range.map((x, i) => [x, dayReads[i]!]));
    const first = firstRead;
    const before = { you: lineupOf(first?.get(a.team_key) ?? []), opponent: lineupOf(first?.get(oppKey) ?? []) };
    const known = (players: YahooPlayer[]) => starters(players).map((p) => p.name).filter((n) => resolvePlayer(n, snapshot.players).status === "matched");
    for (const day of range) {
      const both = byDay.get(day)!;
      for (const [side, key, list] of [["you", a.team_key, setMine], ["opponent", oppKey, setOpp]] as const) {
        const players = both.get(key) ?? [], now = lineupOf(players), copy = now === before[side];
        before[side] = now;
        if (!now || !scheduleDays[day]?.length) continue;
        if (day > today && copy) unset[side].push(day);
        else list.push({ date: day, starters: known(players) });
      }
    }
    if (setOpp.some((x) => x.date > today)) notes.push("The opponent's lineup for days to come is what Yahoo shows now; they can still change it.");
    if (unset.you.length || unset.opponent.length)
      notes.push(`Not set on Yahoo yet (the same lineup as the day before), so the best lineup is used: ${[...(unset.you.length ? [`your team ${unset.you.join(", ")}`] : []), ...(unset.opponent.length ? [`the opponent ${unset.opponent.join(", ")}`] : [])].join("; ")}.`);
  }

  const mine = me.players.map(refOf), theirs = opp.players.map(refOf);
  applySaid([...(a.plays ?? []), ...(a.return_dates ?? [])], mine, theirs, snapshot);
  const request: AnalyzeInput = {
    league: league as AnalyzeInput["league"],
    roster: mine,
    as_of: today,
    schedule_days: scheduleDays,
    matchup: {
      opponent: theirs,
      ...(m.week_start ? { week_start: m.week_start } : {}), ...(m.period_end ? { period_end: m.period_end } : {}),
      opponent_name: m.opponent_name ?? opp.team_name, week_label: `Week ${m.week}`,
      ...(soFar ? { so_far: { ...(soFar as AnyObj), games_left: gl.games } as never } : {}),
      ...(a.scenarios ? { scenarios: a.scenarios } : {}), ...(a.lineup ? { lineup: a.lineup } : {}),
      ...(daily ? { daily: { from, ...(setMine.length ? { set_lineup: setMine } : {}), ...(setOpp.length ? { opponent_set_lineup: setOpp } : {}),
        ...(a.start?.length ? { start: a.start } : {}), ...(a.bench?.length ? { bench: a.bench } : {}) } } : {}),
      ...(a.weeks ? { weeks: a.weeks } : {}),
    },
    ...(a.availability ? { availability: a.availability } : {}),
    team_name: me.team_name,
  } as AnalyzeInput;
  const read = { today, week: m.week, period: [m.week_start, m.period_end], counted_from: from, today_state: gl.today?.state ?? null,
    live_score: soFar ? (beforeToday ? "so_far_before_today" : "so_far") : "none",
    set_lineup_days: { you: setMine.length, opponent: setOpp.length }, days_not_set: unset };
  return { ready: true, request, notes, snapshot, bundled, m, league, weekly_add_limit, daily, from, end, read };
}

export async function analyzeYahooMatchup(a: MatchupArgs, d: MatchupDeps): Promise<AnyObj> {
  const p = await prepareYahooMatchup(a, d);
  if (!p.ready) return p.result;
  const { request, notes, snapshot, bundled, m, weekly_add_limit, daily, from, end, read } = p;
  const today = d.today;
  const run = () => runEngine(request, snapshot);
  let out = run();
  // Streaming: the free-agent lists are sorted by the categories the first run finds still open (issue #48), then it runs again.
  if (a.streaming && daily && from <= end) {
    const open = ((out.matchup?.category_status?.categories ?? []) as { category: string; status: string }[]).filter((c) => c.status !== "decided").map((c) => c.category);
    const fa = await d.reads.freeAgents(a.league_key, [...open.slice(0, 9), "yahoo_rank"]);
    notes.push(...fa.notes);
    const used = m.games?.you?.adds_used;
    request.matchup!.daily!.stream = {
      candidate_lists: fa.lists as never,
      ...(typeof weekly_add_limit === "number" && used !== undefined ? { adds_left: Math.max(0, weekly_add_limit - used) } : {}),
      ...(a.targets?.length ? { targets: a.targets } : {}), ...(a.keep?.length ? { keep: a.keep } : {}),
    };
    out = run();
  } else if (a.streaming && !daily) notes.push("This league sets lineups weekly, so there is no day-by-day streaming plan.");
  finishOut(out, snapshot, bundled, today);

  // Cards come back as HTML in the answer, never as files: Yahoo's terms do not allow storing its data. The card data itself and
  // the team check's blocks are left out, so the answer stays small enough for a chat app.
  const mo = (out.matchup ?? {}) as AnyObj;
  const cards: Record<string, string> = a.cards ? {
    ...(mo.card ? { matchup: renderMatchupCard(mo.card as MatchupCard) } : {}),
    ...(mo.lineup_card ? { lineup: renderLineupCard(mo.lineup_card as LineupCard) } : {}),
    ...(mo.streaming_card ? { streaming: renderStreamingCard(mo.streaming_card as StreamingCard) } : {}),
  } : {};
  const { lineup_card: _l, streaming_card: _s, ...shown } = mo;
  const { players: _p, team_card: _t, categories: _c, ...rest } = out;
  const analysis: AnyObj = { ...rest, matchup: a.cards ? shown : mo };
  return {
    found: true, so_far: m.so_far, games: m.games, analysis, ...(a.cards ? { cards_html: cards } : {}), notes,
    read,
  };
}
