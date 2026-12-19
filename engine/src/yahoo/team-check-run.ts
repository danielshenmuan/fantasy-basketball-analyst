/**
 * Issue #172: a Yahoo team check done in code, end to end. Yahoo -> connector -> calculator -> Claude. The model never retypes a
 * roster: this reads the league's settings and every team's roster (yours with positions, slots and injuries), in a roto league
 * also the standings' season totals, builds the calculator's request itself and runs it. Claude passes only what the user says
 * (a stated punt, a return date) and explains the trimmed result.
 */
import type { AnalyzeInput, PlayerRef } from "../analyze";
import { parsePositions } from "../lineup";
import type { YahooPlayer } from "./vendor/reader";
import { isIlSlot } from "./vendor/reader";
import { rotoTotals, scoredCategories, toLeagueRosters } from "./map";
import { AnalysisError, applySaid, finishOut, refOf, renderCards, runEngine, trimResult, type RunDeps } from "./run-common";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;
type TeamRoster = { team_key: string; team_name: string; players: YahooPlayer[] };

/** What the run reads from Yahoo; tools.ts wires these to its own reads (readsFor). */
export interface TeamCheckReads {
  league(leagueKey: string, teamKey: string): Promise<{ league: AnyObj; notes: string[] }>;
  allRosters(leagueKey: string): Promise<TeamRoster[]>;
  standings(leagueKey: string): Promise<AnyObj>;
  settings(leagueKey: string): Promise<AnyObj>;
}
export interface TeamCheckDeps extends RunDeps { reads: TeamCheckReads }
export interface TeamCheckArgs {
  team_key: string; league_key: string;
  /** The categories the user says they punt (their own choice, never suggested). */
  punt?: string[];
  /** Dates the user gives for one of their players' return. */
  return_dates?: { name: string; return_date: string }[];
  /** false: skip the leaguemates' rosters (no rank in the league). Default true. */
  league_rank?: boolean;
  /** Also return the drawn cards as HTML. */
  cards?: boolean;
}

/** Issue #147: a player in an IL slot whom Yahoo lists healthy counts as active, so say why the roster is over. */
const healthyInIl = (players: YahooPlayer[]): string[] => players.filter((p) => isIlSlot(p.slot) && p.status === "OK").map((p) =>
  `${p.name} sits in an IL slot but Yahoo lists him healthy, so he counts as an active player: the roster is one over until he is moved back or someone is dropped.`);

/** Active players with no positions, in a league with named slots: they could only fill UTIL, so the run stops and names them. */
function missingPositions(league: AnyObj, mine: PlayerRef[], others: { team: string; roster: { name: string; status?: string; positions?: string | string[] }[] }[]): string | null {
  if (!Array.isArray(league.slots) || !league.slots.some((s: string) => s !== "UTIL")) return null;
  const none = (list: { name: string; status?: string; positions?: string | string[] }[]) => list.filter((r) => r.status !== "IL" && !parsePositions(r.positions)).map((r) => r.name);
  const parts = [...(none(mine).length ? [`your roster: ${none(mine).join(", ")}`] : []),
    ...others.flatMap((t) => (none(t.roster).length ? [`${t.team}: ${none(t.roster).join(", ")}`] : []))];
  return parts.length ? `positions_missing: Yahoo sent no positions for ${parts.join("; ")}. The league has named lineup slots, so a player without positions could only fill UTIL and the result would be wrong: no result is shown. Look the player up with yahoo_players; ask the user only if Yahoo has none.` : null;
}

/** The weekly simulation's copies: names that matched, each player's basis (already on `players`) and the raw probabilities. */
function trimTeamCheck(t: AnyObj): AnyObj {
  if (t.matchup) {
    const { players_basis: _b, each_category_prob: _p, names, ...m } = t.matchup;
    const odd = Array.isArray(names) ? names.filter((n: AnyObj) => n?.status !== "matched") : [];
    t.matchup = { ...m, ...(odd.length ? { names: odd } : {}) };
  }
  return t;
}

export async function analyzeYahooTeamCheck(a: TeamCheckArgs, d: TeamCheckDeps): Promise<AnyObj> {
  const today = d.today;
  const { league, notes: leagueNotes } = await d.reads.league(a.league_key, a.team_key);
  const notes: string[] = [...leagueNotes];
  const all = await d.reads.allRosters(a.league_key);
  const me = all.find((t) => t.team_key === a.team_key);
  if (!me) throw new AnalysisError(`Team ${a.team_key} is not in league ${a.league_key}: read yahoo_my_teams for the right keys.`);
  if (!me.players.length) return { analyzed: false, note: "No players on your roster: the league may not have drafted yet, or it is inactive this season. There is nothing to check." };
  notes.push(...healthyInIl(me.players));

  const { snapshot, bundled } = await d.snapshot();
  const mine = me.players.map(refOf);
  applySaid((a.return_dates ?? []).map((x) => ({ ...x, side: "you" as const })), mine, [], snapshot);
  const roto = league.format === "roto";
  const others = roto || a.league_rank !== false ? toLeagueRosters(all, a.team_key).filter((t) => t.roster.length) : [];
  const stop = missingPositions(league, mine, roto ? [] : others);
  if (stop) throw new AnalysisError(stop);

  const request: AnalyzeInput = { league: { ...league } as AnalyzeInput["league"], roster: mine, as_of: today, team_name: me.team_name } as AnalyzeInput;
  if (a.punt?.length) request.punt = a.punt;
  if (roto) {
    // Roto: every team's season totals from the standings (made and attempted shots as Yahoo sends them), and every roster.
    const totals = rotoTotals(await d.reads.standings(a.league_key), scoredCategories(await d.reads.settings(a.league_key)));
    const byKey = new Map(others.map((t) => [t.team_key, t]));
    if (!totals.some((t) => t.team_key === a.team_key)) throw new AnalysisError("Your team is not in the league's standings, so the roto projection cannot run.");
    request.league.standings = totals.map((t) => t.team_key === a.team_key
      ? { team: t.team, me: true, totals: t.totals }
      : { team: t.team, totals: t.totals, roster: (byKey.get(t.team_key)?.roster ?? []) as PlayerRef[] });
    request.team_name = totals.find((t) => t.team_key === a.team_key)!.team;
  } else {
    // Issue #210: with two or more leaguemates read, the team is compared only with them (league_rank); no weekly simulation
    // against typical teams. Otherwise that simulation gives the week win chance; the slots come from league.slots.
    // The week is this week (a week inside a longer matchup period moves to that period's start), not the data file's.
    // Points leagues have no league rank yet, so they keep the weekly simulation.
    if (others.length >= 2 && !league.scoring) request.league_rosters = others;
    else {
      const d0 = new Date(today + "T00:00:00Z"); d0.setUTCDate(d0.getUTCDate() - ((d0.getUTCDay() + 6) % 7));
      request.matchup = { week_start: d0.toISOString().slice(0, 10) } as AnalyzeInput["matchup"];
      if (others.length) request.league_rosters = others;
    }
  }

  const out = finishOut(runEngine(request, snapshot), snapshot, bundled, today);
  const cards = a.cards ? renderCards(out) : undefined;
  if (cards) { delete cards.matchup; delete cards.lineup; delete cards.streaming; }
  return {
    analyzed: true, analysis: trimTeamCheck(trimResult(out)), ...(cards ? { cards_html: cards } : {}), notes,
    read: { today, format: league.format ?? null, team: me.team_name, players: me.players.length, leaguemates: others.length, ...(a.punt?.length ? { punt: a.punt } : {}) },
  };
}
