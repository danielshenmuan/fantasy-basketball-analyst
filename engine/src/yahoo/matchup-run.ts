/**
 * Issue #168: a Yahoo matchup analysed in code, end to end. Yahoo -> connector -> calculator -> Claude. The model never retypes a
 * roster: this reads both teams (positions, slots, injuries), each side's real set lineup for every day left, the live score and
 * the games left, builds the calculator's request itself and runs it. Claude passes the question and what only the user knows
 * (scenarios, a lineup, who plays), then explains the result.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeLeague, type AnalyzeInput, type PlayerRef, type Scenario } from "../analyze";
import { renderMatchupCard, type MatchupCard } from "../card";
import { renderLineupCard, type LineupCard } from "../card-lineup";
import { finalOf } from "../periodover";
import type { ScheduleSource } from "../schedule";
import { resolvePlayer, type Snapshot } from "../snapshot";
import { markBundled, markStale } from "../stale";
import type { YahooPlayer } from "./vendor/reader";
import { isIlSlot } from "./vendor/reader";
import { toPlayerRef } from "./map";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

/** What the run reads from Yahoo; tools.ts wires these to its own reads. */
export interface MatchupReads {
  /** The matchup as yahoo_matchup returns it (with `opponent_team_key`). */
  matchup(teamKey: string, week?: number): Promise<AnyObj>;
  roster(teamKey: string, date?: string): Promise<{ team_key: string; team_name: string; players: YahooPlayer[] }>;
  /** Several teams' rosters on one day, in 1 Yahoo call. */
  rosters(teamKeys: string[], date: string): Promise<Map<string, YahooPlayer[]>>;
  league(leagueKey: string, teamKey: string): Promise<{ league: AnyObj; notes: string[] }>;
}
export interface MatchupDeps {
  reads: MatchupReads;
  schedule: ScheduleSource;
  snapshot: () => Promise<{ snapshot: Snapshot; bundled: boolean }>;
  today: string;
  /** Where card files go (default: a new temp folder). */
  cardDir?: () => string;
}
export interface MatchupArgs {
  team_key: string; league_key: string; week?: number;
  /** What only the user knows. */
  scenarios?: Scenario[]; lineup?: string[]; availability?: AnalyzeInput["availability"];
  /** The user's answer for each OUT player not in an IL slot (issue #164). */
  plays?: { name: string; plays: boolean }[];
  weeks?: number;
}

const addDays = (d: string, n: number) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string): string[] => { const out: string[] = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; };

/** The calculator's player entry: only what it reads, with the host's positions. */
function refOf(p: YahooPlayer, plays: Map<string, boolean>): PlayerRef {
  const r = toPlayerRef(p);
  const out: PlayerRef = { name: r.name };
  if (r.positions) out.positions = r.positions;
  if (r.status === "IL") out.status = "IL";
  if (r.injury) out.injury = r.injury;
  const answered = plays.get(r.name.toLowerCase());
  if (answered !== undefined) out.plays = answered;
  return out;
}
/** Starters on a day: every player in a lineup slot (not bench, not injured list, not NA). */
const starters = (players: YahooPlayer[]) => players.filter((p) => p.slot && !/^(BN|NA)$/i.test(p.slot) && !isIlSlot(p.slot));
/** Who starts in which slot, to compare one day's lineup with the next. */
const lineupOf = (players: YahooPlayer[]) => starters(players).map((p) => `${p.player_key}:${p.slot}`).sort().join("|");

export async function analyzeYahooMatchup(a: MatchupArgs, d: MatchupDeps): Promise<AnyObj> {
  const m = await d.reads.matchup(a.team_key, a.week);
  if (!m.found) return m;
  const notes: string[] = [...(m.notes ?? [])];
  const oppKey: string | undefined = m.opponent_team_key;
  if (!oppKey) return { found: true, note: "Yahoo names no opponent for this matchup, so there is nothing to analyse.", ...m };
  const { league, notes: leagueNotes } = await d.reads.league(a.league_key, a.team_key);
  notes.push(...leagueNotes);
  const today = d.today;
  // A finished matchup: the final is the categories won and lost on the score as it stands, with nothing to simulate.
  if (m.period_end && m.period_end < today) return { found: true, over: true, week: m.week, week_start: m.week_start, period_end: m.period_end, opponent_name: m.opponent_name,
    ...(m.so_far ? { final: finalOf({ league, roster: [], matchup: { so_far: m.so_far } } as unknown as AnalyzeInput) } : {}), so_far: m.so_far, games: m.games, notes: [...notes, "This matchup period is over: the live score is the final score."] };

  const plays = new Map((a.plays ?? []).map((x) => [x.name.toLowerCase(), x.plays]));
  const [me, opp] = [await d.reads.roster(a.team_key), await d.reads.roster(oppKey)];

  // Games left, and what to do about today's games (issue #140).
  let from = m.week_start && m.week_start > today ? m.week_start : today;
  const end: string = m.period_end ?? addDays(from, 6);
  let gl = await d.schedule.gamesLeft(from, end, today);
  if (gl.today?.state === "final") { from = addDays(today, 1); gl = await d.schedule.gamesLeft(from, end, today); }
  const soFar = m.so_far && m.so_far_before_today && gl.today?.state !== "final" ? m.so_far_before_today : m.so_far;

  const { snapshot, bundled } = await d.snapshot();
  const scheduleDays = await d.schedule.days(m.week_start && m.week_start < from ? m.week_start : from, end);

  // The lineup each side has set for every day left. Yahoo shows a day nobody has set as a copy of the day before (checked live
  // Dec 15), so a coming day that is an exact copy is not a set lineup: the best lineup is used for it. Taken as set, an idle
  // copy leaves players with games on the bench (3% instead of 46% in one live league).
  const daily = league.lineup_lock === "daily";
  const setMine: { date: string; starters: string[] }[] = [], setOpp: { date: string; starters: string[] }[] = [];
  const unset = { you: [] as string[], opponent: [] as string[] };
  if (daily && from <= end) {
    const on = async (day: string) => day === today ? new Map([[a.team_key, me.players], [oppKey, opp.players]]) : d.reads.rosters([a.team_key, oppKey], day);
    const first = from > today ? await on(addDays(from, -1)) : null;
    const before = { you: lineupOf(first?.get(a.team_key) ?? []), opponent: lineupOf(first?.get(oppKey) ?? []) };
    const known = (players: YahooPlayer[]) => starters(players).map((p) => p.name).filter((n) => resolvePlayer(n, snapshot.players).status === "matched");
    for (const day of daysBetween(from, end)) {
      const both = await on(day);
      for (const [side, key, list] of [["you", a.team_key, setMine], ["opponent", oppKey, setOpp]] as const) {
        const players = both.get(key) ?? [], now = lineupOf(players), copy = now === before[side];
        before[side] = now;
        if (!now || !scheduleDays[day]?.length) continue;
        if (day > today && copy) unset[side].push(day);
        else list.push({ date: day, starters: known(players) });
      }
    }
    if (setOpp.length) notes.push("The opponent's lineup for days to come is what Yahoo shows now; he can still change it.");
    if (unset.you.length || unset.opponent.length)
      notes.push(`Not set on Yahoo yet (the same lineup as the day before), so the best lineup is used: ${[...(unset.you.length ? [`your team ${unset.you.join(", ")}`] : []), ...(unset.opponent.length ? [`the opponent ${unset.opponent.join(", ")}`] : [])].join("; ")}.`);
  }

  const request: AnalyzeInput = {
    league: league as AnalyzeInput["league"],
    roster: me.players.map((p) => refOf(p, plays)),
    schedule_days: scheduleDays,
    matchup: {
      opponent: opp.players.map((p) => refOf(p, plays)),
      ...(m.week_start ? { week_start: m.week_start } : {}), ...(m.period_end ? { period_end: m.period_end } : {}),
      opponent_name: m.opponent_name ?? opp.team_name, week_label: `Week ${m.week}`,
      ...(soFar ? { so_far: { ...(soFar as AnyObj), games_left: gl.games } as never } : {}),
      ...(a.scenarios ? { scenarios: a.scenarios } : {}), ...(a.lineup ? { lineup: a.lineup } : {}),
      ...(daily ? { daily: { from, ...(setMine.length ? { set_lineup: setMine } : {}), ...(setOpp.length ? { opponent_set_lineup: setOpp } : {}) } } : {}),
      ...(a.weeks ? { weeks: a.weeks } : {}),
    },
    ...(a.availability ? { availability: a.availability } : {}),
    team_name: me.team_name,
  } as AnalyzeInput;

  const out = analyzeLeague(request, snapshot);
  markStale(out as never, snapshot, today);
  if (bundled) markBundled(out as never, snapshot);

  // Cards go to files, exactly as the calculator draws them; the chat app shows them untouched.
  const mo = (out as AnyObj).matchup ?? {};
  const cards: Record<string, string> = {};
  const dir = () => (dirPath ??= (d.cardDir ? d.cardDir() : mkdtempSync(join(tmpdir(), "fantasy-analyst-cards-"))));
  let dirPath: string | undefined;
  if (mo.card) { cards.matchup = join(dir(), "matchup.html"); writeFileSync(cards.matchup, renderMatchupCard(mo.card as MatchupCard) + "\n"); }
  if (mo.lineup_card) { cards.lineup = join(dir(), "lineup.html"); writeFileSync(cards.lineup, renderLineupCard(mo.lineup_card as LineupCard) + "\n"); }
  return {
    found: true, so_far: m.so_far, games: m.games, analysis: out, card_files: cards, notes,
    read: { today, week: m.week, period: [m.week_start, m.period_end], counted_from: from, today_state: gl.today?.state ?? null,
      live_score: soFar ? (m.so_far_before_today && soFar === m.so_far_before_today ? "so_far_before_today" : "so_far") : "none",
      set_lineup_days: { you: setMine.length, opponent: setOpp.length }, days_not_set: unset },
  };
}
