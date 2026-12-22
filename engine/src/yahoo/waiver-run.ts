/**
 * Issue #173: a Yahoo waiver check done in code, end to end, like the matchup (#168). The connector reads the user's roster, the
 * matchup (live score, real opponent, set lineups) and the free-agent lists itself, builds the calculator's request and runs it.
 * Claude passes only what the user says (targets, a stated punt, players they are thinking of adding, who is out) and explains
 * the finished result. No roster or list goes through the model.
 */
import type { AnalyzeInput, PlayerRef, WaiverInput } from "../analyze";
import { categoryCode } from "../anycat";
import { parsePositions } from "../lineup";
import { toLeagueRosters } from "./map";
import type { RotoStandingInput } from "../analyzeRoto";
import { prepareYahooMatchup, type MatchupDeps, type MatchupReads } from "./matchup-run";
import { AnalysisError, finishOut, refOf, renderCards, runEngine } from "./run-common";
import type { YahooPlayer } from "./vendor/reader";
import type { CategoryStatus } from "../catstatus";
import { priorityOf, targetOrder } from "../forecast";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

export interface WaiverReads extends MatchupReads {
  /** Every team's roster in the league (roto: the other teams are projected too). */
  allRosters(leagueKey: string): Promise<{ team_key: string; team_name: string; players: YahooPlayer[] }[]>;
  /** Roto: each team's season totals by the league's category names. */
  rotoTotals(leagueKey: string): Promise<{ team_key: string; team: string; totals: Record<string, number> }[]>;
  /** Available players by name (free agents and waivers in this league), and who has a player who is not available. */
  search(leagueKey: string, name: string): Promise<{ name: string; positions?: string | string[]; injury?: string; on_waivers?: boolean; owner: string | null }[]>;
}
export interface WaiverDeps extends Omit<MatchupDeps, "reads"> { reads: WaiverReads }
export interface WaiverArgs {
  team_key: string; league_key: string;
  /** Categories the user is going for. */
  targets?: string[];
  /** Categories the user has stated they punt (never suggested). */
  punt?: string[];
  /** Players the user is thinking of adding: looked up on Yahoo by name. */
  consider?: string[];
  availability?: AnalyzeInput["availability"];
  /** One window to sort the free-agent lists over, when the user asks; default BLEND_WINDOWS (issue #214). */
  window?: "last7" | "last30" | "season";
  horizon_weeks?: number; top?: number; rank_by?: "horizon" | "this_matchup";
  /** Also return the drawn cards as HTML. */
  cards?: boolean;
  weeks?: number;
}

/**
 * Issue #214 (Daniel's decision, Dec 18): the free-agent lists are read over these windows (Yahoo has no 14-day view), merged, and
 * ordered by each player's blended value, which carries the 14-day window from the data file. Slow is fine: one Yahoo call per
 * sort and window, read together.
 */
export const BLEND_WINDOWS = ["last7", "last30", "season"] as const;
/**
 * Issue #246 (live, Dec 20): every sort over all three windows was 24 to 27 Yahoo lists, which doubled the read time (about 18 to
 * 35 seconds) and left this matchup's numbers no time. So only the first window is read by every sort; the others are read with
 * Yahoo's rank list alone, which the pool takes in full (pool.ts WINDOW_RANK).
 */
export const RANK_ONLY_WINDOWS = ["last30", "season"] as const;

/** Lists the user names in `consider` go in as one extra list; buildPool keeps its first 5 (the fallback share). */
export const MAX_CONSIDER = 5;
const POINTS_SORTS = 3;
/**
 * Live checks (Dec 16): 58 candidates measured in full took 48 to 83 seconds, past what a chat app waits for one tool; cutting
 * the pool to 30 by list order lost the best pickup in two leagues. So every candidate is screened on a shorter run and only
 * the best SCREEN_TO are measured in full (`waiver.screen_to`).
 */
export const MAX_CATEGORY_SORTS = 8, SCREEN_TO = 30;
/**
 * Issue #222: the whole run (reading plus calculating) aims to answer within this many milliseconds: a live run once took past a
 * minute and the chat app stopped waiting. Whatever reading leaves is the calculator's budget (`waiver.time_budget_ms`, at least
 * MIN_CALC_MS): past it the optional parts are skipped and listed in `waiver.partial`; the ranked moves are always measured in full.
 */
export const RUN_BUDGET_MS = 45_000, MIN_CALC_MS = 5_000;

/** The positions check, before anything runs (#158): with named slots, every active player and candidate needs his positions. */
function positionsCheck(league: AnyObj, roster: PlayerRef[], candidates: { name: string; positions?: unknown }[]): void {
  if (!Array.isArray(league.slots) || !league.slots.length) return;
  const you = roster.filter((r) => r.status !== "IL" && !parsePositions(r.positions)).map((r) => r.name);
  const fa = [...new Set(candidates.filter((c) => !parsePositions(c.positions as never)).map((c) => c.name))];
  if (you.length || fa.length) throw new AnalysisError(`positions_missing: the league has named lineup slots, and Yahoo sent no positions for ${[
    ...(you.length ? [`your roster: ${you.join(", ")}`] : []), ...(fa.length ? [`free agents: ${fa.join(", ")}`] : []),
  ].join("; ")}. Without them a player can only fill a UTIL slot and the result would be wrong, so nothing was run.`);
}

/** ANA-273: the open categories (not decided), in the order the free-agent lists are read: streaming priority, then closeness. */
export function sortOrder(cats: CategoryStatus[]): string[] {
  return targetOrder(cats.filter((c) => c.status !== "decided").map((c) => ({ category: c.category as string, win_pct: c.win_pct, ...priorityOf(c) }))).map((c) => c.category);
}

/** The sorts to read: the categories still open in the matchup (all of the league's without one), then Yahoo's rank. */
function sortsFor(league: AnyObj, open: string[] | null, targets: string[]): string[] {
  if (league.format === "points") {
    const w = Object.entries((league.scoring ?? {}) as Record<string, number>).filter(([k, v]) => v > 0 && categoryCode(k)).sort((a, b) => b[1] - a[1]);
    return [...w.slice(0, POINTS_SORTS).map(([k]) => k), "yahoo_rank"];
  }
  // The user's targets first, then the open categories in the order given (closest first), never a lower-is-better one (TO, PF:
  // Yahoo's list sorted by fewest is players who have not played).
  const code = (c: string) => categoryCode(c);
  const want = new Set(targets.map(code));
  const cats = (open ?? ((league.categories ?? []) as string[])).filter((c) => !["TO", "PF"].includes(code(c) ?? ""));
  const ordered = [...cats.filter((c) => want.has(code(c))), ...cats.filter((c) => !want.has(code(c)))];
  return [...ordered.slice(0, MAX_CATEGORY_SORTS), "yahoo_rank"];
}

/** Players the user named: each must be one player Yahoo finds, and available in this league. */
async function considered(d: WaiverDeps, leagueKey: string, names: string[], notes: string[]): Promise<AnyObj | null> {
  if (!names.length) return null;
  if (names.length > MAX_CONSIDER) throw new AnalysisError(`At most ${MAX_CONSIDER} players can be named at once; ${names.length} were.`);
  const players: AnyObj[] = [];
  for (const name of names) {
    const hits = await d.reads.search(leagueKey, name);
    const norm = (x: string) => x.replace(/['\u2019\u2018`\u00b4]/g, "").trim().toLowerCase();
    const exact = hits.filter((h) => norm(h.name) === norm(name));
    const pick = exact.length === 1 ? exact : hits;
    if (pick.length === 0) throw new AnalysisError(`names: Yahoo finds no player called "${name}". Ask the user who they meant.`);
    if (pick.length > 1) throw new AnalysisError(`names: "${name}" could be ${pick.slice(0, 5).map((h) => h.name).join(" or ")}. Ask the user which one.`);
    const p = pick[0]!;
    if (p.owner !== null) { notes.push(`${p.name} is not available in this league (already on a roster), so he was not checked.`); continue; }
    players.push({ name: p.name, ...(p.positions?.length ? { positions: p.positions } : {}), ...(p.injury ? { injury: p.injury } : {}), ...(p.on_waivers ? { on_waivers: true } : {}) });
  }
  return players.length ? { by: "asked by the user", asked: true, players } : null;
}

/**
 * Keeps what Claude needs to explain the waiver: the card data and the per-player blocks stay out (they are big). A player not
 * ranked keeps his explanation only when the user named him (the skill relays it only then); asking about another one is a
 * second call with him in `consider`.
 */
function trimWaiver(w: AnyObj, asked: Set<string>): AnyObj {
  const { card: _c, streaming_card: _s, players_basis: _pb, names: _n, ...rest } = w;
  if (Array.isArray(rest.not_ranked)) rest.not_ranked = rest.not_ranked.map((u: AnyObj) => ({ add: u.add, reason: u.reason, ...(asked.has(String(u.add).toLowerCase()) ? { explanation: u.explanation } : {}) }));
  if (Array.isArray(rest.moves)) rest.moves = rest.moves.map((m: AnyObj) => { const { add_basis: b, ...x } = m; return b?.role_change ? { ...x, role_change: b.role_change } : x; });
  return rest;
}

export async function analyzeYahooWaiver(a: WaiverArgs, d: WaiverDeps): Promise<AnyObj> {
  const today = d.today;
  // Where the time goes (issue #173: a chat app may stop waiting near a minute): the calculator, and everything else (Yahoo,
  // the schedule and the data file).
  const t0 = performance.now();
  let calcMs = 0;
  const calc = (r: AnalyzeInput, snap: Parameters<typeof runEngine>[1]) => { const t = performance.now(); try { return runEngine(r, snap); } finally { calcMs += performance.now() - t; } };
  let leagueRead: Awaited<ReturnType<MatchupReads["league"]>> | undefined;
  const reads: WaiverReads = { ...d.reads, league: async (lk, tk) => (leagueRead ??= await d.reads.league(lk, tk)) };
  const { league, notes: leagueNotes, weekly_add_limit } = await reads.league(a.league_key, a.team_key);
  const notes: string[] = [...leagueNotes];
  const windows = a.window ? [a.window] : [...BLEND_WINDOWS];
  const roto = league.format === "roto";

  // The matchup, when there is one to count (#68): this matchup's number beside each move, and the open categories for the sorts.
  let request: AnalyzeInput, snapshot, bundled: boolean, adds_left: number | undefined, read: AnyObj = { today };
  let open: string[] | null = null;
  const prepared = roto ? null : await prepareYahooMatchup({ team_key: a.team_key, league_key: a.league_key, ...(a.availability ? { availability: a.availability } : {}), ...(a.weeks ? { weeks: a.weeks } : {}) }, { ...d, reads });
  if (prepared?.ready) {
    ({ request, snapshot, bundled } = prepared);
    notes.push(...prepared.notes.filter((n) => !leagueNotes.includes(n)));
    read = { ...prepared.read, matchup: true };
    const used = prepared.m.games?.you?.adds_used;
    if (typeof weekly_add_limit === "number" && used !== undefined) adds_left = Math.max(0, weekly_add_limit - used);
    // First run: which categories are still open this matchup (issue #48 sorts the lists by them).
    const first = calc(request, snapshot);
    const cats = (first.matchup?.category_status?.categories ?? []) as CategoryStatus[];
    // ANA-273: by streaming priority (close first, then the likely losses adds can bring back and the likely wins the opponent can
    // make close), closest to even within each; decided categories are left out.
    if (cats.length) open = sortOrder(cats);
  } else {
    if (prepared && !prepared.ready) {
      const r = prepared.result;
      notes.push(r.over ? "This matchup period is over, so the moves are scored on the weeks to come." : r.note ? String(r.note) : "No matchup this week, so the moves are scored on the weeks to come.");
    }
    const me = await reads.roster(a.team_key);
    if (!me.players.length) return { found: true, analyzed: false, note: "No players on this roster: the league may not have drafted yet, or it is inactive this season." };
    ({ snapshot, bundled } = await d.snapshot());
    request = { league: league as AnalyzeInput["league"], roster: me.players.map(refOf), as_of: today, team_name: me.team_name, ...(a.availability ? { availability: a.availability } : {}) } as AnalyzeInput;
    if (roto) {
      const [totals, all] = [await reads.rotoTotals(a.league_key), await reads.allRosters(a.league_key)];
      const byKey = new Map(all.map((t) => [t.team_key, t.players]));
      request.league = { ...request.league, standings: totals.map((t): RotoStandingInput => t.team_key === a.team_key
        ? { team: t.team, me: true, totals: t.totals }
        : { team: t.team, totals: t.totals, roster: (byKey.get(t.team_key) ?? []).map(refOf) }) } as AnalyzeInput["league"];
    } else {
      try {
        const sched = await d.schedule.days(today, typeof league.season_end === "string" ? league.season_end : today);
        if (Object.keys(sched).length) request.schedule_days = sched;
      } catch { /* the data file's schedule is used */ }
    }
    read = { today, matchup: false };
  }

  // The free-agent lists (players on waivers too: a waiver claim is a move), plus the players the user named.
  const sorts = sortsFor(league, open, a.targets ?? []);
  // Issue #213: the leaguemates' real rosters, read alongside: moves are scored against those teams, not simulated drafts.
  const freeAgents = async () => {
    if (a.window) return reads.freeAgents(a.league_key, sorts, windows);
    const [full, rank] = await Promise.all([reads.freeAgents(a.league_key, sorts, ["last7"]), reads.freeAgents(a.league_key, ["yahoo_rank"], [...RANK_ONLY_WINDOWS])]);
    return { lists: [...full.lists, ...rank.lists], notes: [...new Set([...full.notes, ...rank.notes])] };
  };
  const [fa, asked, mates] = await Promise.all([freeAgents(), considered(d, a.league_key, a.consider ?? [], notes),
    roto ? Promise.resolve(undefined) : reads.allRosters(a.league_key).catch(() => undefined)]);
  if (mates) {
    const others = toLeagueRosters(mates, a.team_key);
    if (others.length) request.league_rosters = others;
    else notes.push("Your leaguemates' rosters could not be read, so moves after this matchup are scored against typical teams.");
  } else if (!roto) notes.push("Your leaguemates' rosters could not be read, so moves after this matchup are scored against typical teams.");
  notes.unshift(...fa.notes);
  const lists: AnyObj[] = [...fa.lists];
  if (asked) lists.push(asked);
  positionsCheck(league, request.roster, lists.flatMap((l) => l.players));

  const waiver: WaiverInput = {
    candidate_lists: lists as never,
    ...(adds_left !== undefined && !roto ? { adds_left } : {}),
    ...(a.targets?.length ? { targets: a.targets } : {}), ...(a.punt?.length ? { punt: a.punt } : {}),
    ...(a.horizon_weeks ? { horizon_weeks: a.horizon_weeks } : {}), ...(a.top ? { top: a.top } : {}),
    ...(a.rank_by ? { rank_by: a.rank_by } : {}), ...(a.weeks ? { weeks: a.weeks } : {}),
    screen_to: SCREEN_TO,
    time_budget_ms: Math.max(MIN_CALC_MS, RUN_BUDGET_MS - (performance.now() - t0)),
  };
  request.waiver = waiver;
  const out = finishOut(calc(request, snapshot), snapshot, bundled, today);
  const total = performance.now() - t0;
  const w = (out.waiver ?? {}) as AnyObj;
  // Only the waiver's own cards: the matchup run alongside it is context, its cards belong to the matchup skill.
  const cards = a.cards ? renderCards({ waiver: w }) : {};
  const status = out.matchup?.category_status;
  return {
    found: true,
    waiver: trimWaiver(w, new Set((asked?.players ?? []).map((p: AnyObj) => String(p.name).toLowerCase()))),
    ...(status ? { category_status: status } : {}),
    ...(out.warnings?.length ? { warnings: out.warnings } : {}),
    ...(out.stale_data ? { stale_data: out.stale_data } : {}),
    ...(out.snapshot?.source ? { snapshot: out.snapshot } : {}),
    ...(a.cards ? { cards_html: cards } : {}),
    notes,
    read: { ...read, windows, sorts: [...new Set(fa.lists.map((l) => l.by))], ...(asked ? { asked: asked.players.map((p: AnyObj) => p.name) } : {}), ...(adds_left !== undefined ? { adds_left } : {}),
      seconds: { reading: Math.round((total - calcMs) / 100) / 10, calculator: Math.round(calcMs / 100) / 10 } },
  };
}
