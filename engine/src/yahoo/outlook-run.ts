/**
 * Issue #175: a Yahoo season outlook analysed in code, end to end (the matchup's path, #168). The connector reads the record,
 * the standings, the remaining matchups with every opponent's roster (positions kept), the playoffs and the live score of the
 * week under way, builds the calculator's request itself and runs it. Claude passes only what the user alone knows (a move,
 * return dates), then explains the result. Nothing read from Yahoo goes through the model before the calculator.
 */
import { analyzeLeague, type AnalyzeInput, type PlayerRef } from "../analyze";
import { renderOutlookCard, type OutlookCard } from "../card-outlook";
import type { ScheduleSource } from "../schedule";
import { resolvePlayer, type Snapshot } from "../snapshot";
import { markBundled, markStale } from "../stale";
import type { YahooPlayer } from "./vendor/reader";
import { playedAny, todayNote, toPlayerRef } from "./map";
import { AnalysisError } from "./matchup-run";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

interface Standing { team_key: string; team: string; rank: number | null; wins: number; losses: number; ties: number; points_for: number | null }
interface Remaining { week: number; week_start: string; opponent_team_key: string | null; opponent_name: string | null; status: string }

/** What the run reads from Yahoo; tools.ts wires these to its own reads. */
export interface OutlookReads {
  /** League settings for the request, the playoffs as the league card has them, and the user's remaining regular-season matchups. */
  league(leagueKey: string, teamKey: string): Promise<{ league: AnyObj; notes: string[]; playoffs: { teams: number | null; first_week: string | null }; remaining: Remaining[] }>;
  standings(leagueKey: string): Promise<Standing[]>;
  /** Every team's roster today, with positions, slots and injuries. */
  rosters(leagueKey: string): Promise<{ team_key: string; team_name: string; players: YahooPlayer[] }[]>;
  /** The current matchup as yahoo_matchup returns it (live score, and the score without today's games when they are under way). */
  matchup(teamKey: string): Promise<AnyObj>;
  /** Players by name in the league's context (for a move's added player who is on no roster). */
  search(leagueKey: string, name: string): Promise<YahooPlayer[]>;
}
export interface OutlookDeps {
  reads: OutlookReads;
  schedule: ScheduleSource;
  snapshot: () => Promise<{ snapshot: Snapshot; bundled: boolean }>;
  today: string;
}
export interface OutlookArgs {
  team_key: string; league_key: string;
  /** The change to compare: names only; the connector reads each player from Yahoo. */
  move?: { add?: string; drop?: string; give?: string[]; get?: string[] };
  /** Dates the user gives for a player's return (own roster or a player the move brings in). */
  return_dates?: { name: string; return_date: string }[];
  weeks?: number; runs?: number;
  cards?: boolean;
}

const addDays = (d: string, n: number) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** Yahoo sends "-/-" for a side with no shot of that kind yet: 0 of 0 when the other side's made/attempted came through. */
function fillUntaken(soFar: { you: Record<string, number>; opponent: Record<string, number> }): typeof soFar {
  const out = { you: { ...soFar.you }, opponent: { ...soFar.opponent } };
  for (const [m, a, pct] of [["fgm", "fga", "fg_pct"], ["ftm", "fta", "ft_pct"]] as const)
    for (const [x, other] of [[out.you, out.opponent], [out.opponent, out.you]] as const)
      if (x[a] === undefined && x[pct] === undefined && other[a] !== undefined) { x[m] = 0; x[a] = 0; }
  return out;
}

/** The calculator's player entry: only what it reads, with the host's positions. */
function refOf(p: YahooPlayer): PlayerRef {
  const r = toPlayerRef(p);
  const out: PlayerRef = { name: r.name };
  if (r.positions) out.positions = r.positions;
  if (r.status === "IL") out.status = "IL";
  if (r.injury) out.injury = r.injury;
  return out;
}

const stop = (note: string, extra: AnyObj = {}) => ({ found: true, analyzed: false, note, ...extra });

export async function analyzeYahooOutlook(a: OutlookArgs, d: OutlookDeps): Promise<AnyObj> {
  const today = d.today;
  const lg = await d.reads.league(a.league_key, a.team_key);
  const league = lg.league;
  if (league.format === "roto") throw new AnalysisError("This is a roto league: it has no weekly matchups or playoff bracket. Use the team check instead.");
  const notes: string[] = [...lg.notes];
  const standings = await d.reads.standings(a.league_key);
  if (standings.length && standings.every((t) => t.wins + t.losses + t.ties === 0 && t.rank === null))
    return stop("Every team is 0-0 with no rank: the league may not have drafted yet, or it is inactive this season, so there is no outlook to run.");
  if (!lg.playoffs.teams || !lg.playoffs.first_week) return stop("Yahoo shows no playoffs for this league (no playoff teams or first playoff week), so there is no playoff outlook to run.");
  // Yahoo can still list a period that ended yesterday as under way (its scores settle overnight): a period over is not left to play.
  const periods = (league.matchup_periods ?? []) as { start: string; end: string }[];
  const endOf = (start: string) => periods.find((p) => p.start <= start && start <= p.end)?.end ?? addDays(start, 6);
  const remaining = lg.remaining.filter((w) => endOf(w.week_start) >= today);
  if (!remaining.length) return stop("No regular-season matchups are left: the regular season is over.", { playoffs: lg.playoffs });

  const all = await d.reads.rosters(a.league_key);
  const mine = all.find((t) => t.team_key === a.team_key);
  if (!mine?.players.length) return stop("Your team has no players on the roster: the league may not have drafted yet, or it is inactive this season.");
  const byKey = new Map(all.map((t) => [t.team_key, t]));
  const { snapshot, bundled } = await d.snapshot();

  // The live score of the week under way (it started before today), chosen as the matchup does (issue #140).
  const first = remaining[0]!;
  let soFar: AnyObj | undefined;
  let live: "so_far" | "so_far_before_today" | "none" = "none";
  if (first.week_start < today) {
    const m = await d.reads.matchup(a.team_key);
    if (m.found && m.so_far && m.week_start === first.week_start && m.period_end && today <= m.period_end) {
      let from = today;
      let gl = await d.schedule.gamesLeft(from, m.period_end, today).catch(() => null);
      if (gl?.today?.state === "final") { from = addDays(today, 1); gl = from <= m.period_end ? await d.schedule.gamesLeft(from, m.period_end, today).catch(() => null) : { games: {} }; }
      if (!gl) {
        // The live NBA schedule could not be read: games left from the data file's schedule, today's counted as still to play.
        const games: Record<string, number> = {};
        for (const [x, teams] of Object.entries(snapshot.schedule?.days ?? {})) if (x >= today && x <= m.period_end) for (const t of teams) games[t] = (games[t] ?? 0) + 1;
        gl = { games };
        notes.push("The live NBA schedule could not be read, so the data file's schedule was used and today's games are counted as still to play.");
      }
      const beforeToday = m.so_far_before_today && gl.today?.state !== "final";
      const score = beforeToday ? fillUntaken(m.so_far_before_today) : fillUntaken(m.so_far);
      if (!beforeToday || playedAny(score.you) || playedAny(score.opponent)) {
        soFar = { ...score, games_left: gl.games };
        live = beforeToday ? "so_far_before_today" : "so_far";
      }
      for (const n of (m.notes ?? []) as string[]) if (n !== todayNote(today) && (beforeToday || !n.includes("so_far_before_today leaves"))) notes.push(n);
    } else notes.push("Yahoo sent no live score for the week under way, so it is scored from 0-0.");
  }

  // The NBA schedule to the end of the season: the data file carries it; only days past its end are read from the NBA.
  const end: string | undefined = league.season_end;
  const own = snapshot.schedule?.days ?? {};
  const last = Object.keys(own).sort().at(-1);
  let scheduleDays: Record<string, string[]> | undefined;
  if (end && (!last || last < end)) {
    const from = last && last >= today ? addDays(last, 1) : today;
    try { scheduleDays = await d.schedule.days(from, end); }
    catch { notes.push(`The NBA schedule after ${last ?? today} could not be read: those weeks use an average week of games.`); }
  }

  // What only the user says: return dates, and a move by names. Every player is read from Yahoo, never typed.
  const roster = mine.players.map(refOf);
  const idOf = (n: string) => { const h = resolvePlayer(n, snapshot.players); return h.status === "matched" ? h.player.id : null; };
  const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase() || (idOf(x) !== null && idOf(x) === idOf(y));
  const onMine = (n: string, what: string) => {
    const hit = roster.find((p) => same(p.name, n));
    if (!hit) throw new AnalysisError(`${what}: "${n}" is not on your roster.`);
    return hit.name;
  };
  const elsewhere = async (n: string): Promise<PlayerRef> => {
    for (const t of all) { if (t.team_key === a.team_key) continue; const p = t.players.find((x) => same(x.name, n)); if (p) return refOf(p); }
    const found = await d.reads.search(a.league_key, n);
    const p = found.find((x) => same(x.name, n)) ?? (found.length === 1 ? found[0] : undefined);
    if (!p) throw new AnalysisError(`"${n}" was not found in this league on Yahoo${found.length ? ` (closest: ${found.slice(0, 3).map((x) => x.name).join(", ")})` : ""}.`);
    return refOf(p);
  };
  let move: NonNullable<AnalyzeInput["outlook"]>["move"] | undefined;
  if (a.move) {
    const mv = a.move;
    move = {
      ...(mv.add ? { add: await elsewhere(mv.add) } : {}), ...(mv.drop ? { drop: onMine(mv.drop, "drop") } : {}),
      ...(mv.give?.length ? { give: mv.give.map((n) => onMine(n, "give")) } : {}),
      ...(mv.get?.length ? { get: await Promise.all(mv.get.map(elsewhere)) } : {}),
    };
    if (!move.add && !move.get?.length && !move.drop && !move.give?.length) move = undefined;
  }
  for (const r of a.return_dates ?? []) {
    const hit = [...roster, ...(move?.add && typeof move.add === "object" ? [move.add] : []), ...((move?.get ?? []) as PlayerRef[])].find((p) => same(p.name, r.name));
    if (!hit) throw new AnalysisError(`return_dates: "${r.name}" is not on your roster or in the move.`);
    hit.return_date = r.return_date;
  }

  const record = standings.find((t) => t.team_key === a.team_key);
  const request: AnalyzeInput = {
    league: league as AnalyzeInput["league"],
    roster,
    as_of: today,
    ...(scheduleDays && Object.keys(scheduleDays).length ? { schedule_days: scheduleDays } : {}),
    outlook: {
      record: record ? { wins: record.wins, losses: record.losses, ties: record.ties } : { wins: 0, losses: 0, ties: 0 },
      standings: standings.filter((t) => t.team_key !== a.team_key).map((t) => ({ team: t.team, wins: t.wins, losses: t.losses, ties: t.ties })),
      remaining: remaining.map((w) => {
        const r = w.opponent_team_key ? byKey.get(w.opponent_team_key) : undefined;
        return { week_start: w.week_start, ...(w.opponent_name ? { opponent_name: w.opponent_name } : {}), ...(r?.players.length ? { opponent: r.players.map(refOf) } : {}) };
      }),
      playoffs: { teams: lg.playoffs.teams, first_week: lg.playoffs.first_week },
      ...(soFar ? { so_far: soFar as never } : {}),
      ...(move ? { move } : {}),
      ...(a.weeks ? { weeks: a.weeks } : {}), ...(a.runs ? { runs: a.runs } : {}),
    },
    team_name: mine.team_name,
  } as AnalyzeInput;
  if (!record) notes.push("Your team is not in Yahoo's standings: your record was taken as 0-0.");

  let out: AnyObj;
  try { out = analyzeLeague(request, snapshot) as AnyObj; } catch (e) { throw new AnalysisError(e instanceof Error ? e.message : String(e)); }
  markStale(out as never, snapshot, today);
  if (bundled) markBundled(out as never, snapshot);

  // Only what Claude needs to explain it: the outlook (its card as HTML when asked) and the lines that change what it means.
  // The team check that rides along in the calculator's answer is left out (results count toward the user's usage).
  const { card, ...outlook } = (out.outlook ?? {}) as AnyObj;
  return {
    found: true, analyzed: true,
    team_name: mine.team_name,
    record: request.outlook!.record,
    outlook,
    ...(a.cards && card ? { cards_html: { outlook: renderOutlookCard(card as OutlookCard) } } : {}),
    warnings: out.warnings ?? [],
    ...(out.stale_data ? { stale_data: out.stale_data } : {}),
    ...(bundled ? { snapshot: out.snapshot } : {}),
    notes,
    read: {
      today, weeks_left: remaining.length, first_week: first.week_start, live_score: live,
      opponents_read: request.outlook!.remaining.filter((w) => w.opponent).length,
      ...(scheduleDays ? { schedule_read_from_nba: Object.keys(scheduleDays).length } : {}),
      ...(move ? { move } : {}),
    },
  };
}
