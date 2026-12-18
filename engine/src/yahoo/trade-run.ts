/**
 * Issue #174: a Yahoo trade analysed in code, end to end, on the same path as the matchup (#168). The connector reads every
 * roster in the league in one call (positions, IL, injury tags), Yahoo's rank and % rostered for both sides, and in a roto
 * league the standings; finds the trade partner; builds the calculator's request itself and runs it. Claude passes only what the
 * user says (the players named, the partner, a stated punt, a return date) and explains the result. It never retypes a roster.
 */
import { unresolvedTradeNames, type AnalyzeInput, type PlayerRef } from "../analyze";
import { resolvePlayer } from "../snapshot";
import type { YahooPlayer } from "./vendor/reader";
import { toPlayerRef } from "./map";
import { AnalysisError, finishOut, refOf as baseRef, renderCards, runEngine, trimResult, type RunDeps } from "./run-common";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

export interface TeamRoster { team_key: string; team_name: string; players: YahooPlayer[] }

/** What the run reads from Yahoo; tools.ts wires these to its own reads. */
export interface TradeReads {
  /** Issue #226: `remaining`, the user's regular-season matchups not finished yet (no extra call: the schedule is read for the periods anyway). */
  league(leagueKey: string, teamKey: string): Promise<{ league: AnyObj; notes: string[]; remaining?: { week_start: string; opponent_team_key: string | null }[] }>;
  /** Every team's roster in the league, in 1 Yahoo call. */
  allRosters(leagueKey: string): Promise<TeamRoster[]>;
  /** Yahoo's season rank and % rostered for these players (1 call per 25). */
  withRanks(leagueKey: string, players: YahooPlayer[]): Promise<YahooPlayer[]>;
  /** Roto: each team's season totals by the league's category names. */
  rotoTotals(leagueKey: string): Promise<{ team_key: string; team: string; totals: Record<string, number> }[]>;
}
export interface TradeDeps extends Omit<RunDeps, "schedule"> { reads: TradeReads }
export interface TradeArgs {
  team_key: string; league_key: string;
  /** The other team: its team key or its name as Yahoo shows it. Without it, the team that has every `get` player. */
  partner?: string;
  /** Names as the user said them. */
  give?: string[]; get?: string[];
  search?: boolean; max_players?: number; top?: number;
  /** Only a punt the user has stated. */
  punt?: string[];
  include_low_confidence?: boolean;
  horizon?: "season" | "weeks"; horizon_weeks?: number;
  /** Dates the user gives for a player's return. */
  return_dates?: { name: string; return_date: string }[];
  weeks?: number;
  cards?: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();

/** The calculator's player entry: what it reads, with the host's positions, rank and % rostered. */
function refOf(p: YahooPlayer): PlayerRef {
  const r = toPlayerRef(p, { ranks: true });
  const out: PlayerRef = baseRef(p);
  if (r.rank !== undefined) out.rank = r.rank;
  if (r.pct_rostered !== undefined) out.pct_rostered = r.pct_rostered;
  return out;
}

/** The roster player a typed name means: the same player in the data file, or the same name. */
function onRoster(typed: string, roster: PlayerRef[], snapshot: { players: Parameters<typeof resolvePlayer>[1] }): PlayerRef | undefined {
  const exact = roster.find((r) => norm(r.name) === norm(typed));
  if (exact) return exact;
  const h = resolvePlayer(typed, snapshot.players);
  if (h.status !== "matched") return undefined;
  return roster.find((r) => { const x = resolvePlayer(r.name, snapshot.players); return x.status === "matched" && x.player.id === h.player.id; });
}

/** The partner the user named, by team key or by name (exact, then a single partial match). */
function namedPartner(partner: string, teams: TeamRoster[], myKey: string): TeamRoster {
  const others = teams.filter((t) => t.team_key !== myKey);
  const hit = others.find((t) => t.team_key === partner) ?? others.find((t) => norm(t.team_name) === norm(partner));
  if (hit) return hit;
  const part = others.filter((t) => norm(t.team_name).includes(norm(partner)));
  if (part.length === 1) return part[0]!;
  if (teams.some((t) => t.team_key === partner && t.team_key === myKey)) throw new AnalysisError("That is your own team: name the other team in the trade.");
  throw new AnalysisError(`No single team in this league is called "${partner}". The teams: ${others.map((t) => t.team_name).join(", ")}.`);
}

export async function analyzeYahooTrade(a: TradeArgs, d: TradeDeps): Promise<AnyObj> {
  const give = (a.give ?? []).map(String).filter((x) => x.trim()), get = (a.get ?? []).map(String).filter((x) => x.trim());
  if (!a.search && (!give.length || !get.length)) throw new AnalysisError("Name the players the user gives and gets, or set search: true with the other team as partner.");
  const { league, notes: leagueNotes, remaining } = await d.reads.league(a.league_key, a.team_key);
  const notes: string[] = [...leagueNotes];
  const roto = league.format === "roto";
  if (roto && a.search) throw new AnalysisError("Trade search is not available in a roto league: name the players to give and get.");
  const teams = await d.reads.allRosters(a.league_key);
  const meRaw = teams.find((t) => t.team_key === a.team_key);
  if (!meRaw || !meRaw.players.length) return { found: true, analyzed: false, note: "Your team has no players on the roster, so there is no trade to analyse. The league may not have drafted yet, or it is inactive this season." };
  const { snapshot, bundled } = await d.snapshot();

  // The partner: named by the user, or the one team that has every player the user would get.
  let partnerRaw: TeamRoster | undefined;
  if (a.partner) partnerRaw = namedPartner(String(a.partner), teams, a.team_key);
  else if (get.length) {
    const holders = get.map((n) => teams.filter((t) => t.team_key !== a.team_key && onRoster(n, t.players.map((p) => ({ name: p.name })), snapshot)));
    const missing = get.filter((_, i) => holders[i]!.length === 0);
    if (missing.length) {
      // A name that matches no single player in the data file: ask which player, as the calculator would (#113).
      const unresolved = unresolvedTradeNames({ give: give.map((name) => ({ name })), get: get.map((name) => ({ name })) }, snapshot.players);
      if (unresolved.length) return { found: true, analyzed: false, trade: { mode: "evaluate", unresolved }, notes };
      const onMine = missing.filter((n) => onRoster(n, meRaw.players.map((p) => ({ name: p.name })), snapshot));
      if (onMine.length) throw new AnalysisError(`${onMine.join(", ")} ${onMine.length === 1 ? "is" : "are"} already on your roster: a trade can only bring in players from another team.`);
      throw new AnalysisError(`${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not on any team in this league (a free agent can be added, not traded for).`);
    }
    const keys = new Set(holders.map((h) => h[0]!.team_key));
    if (keys.size > 1) throw new AnalysisError(`The players to get are on different teams (${[...new Set(holders.map((h) => h[0]!.team_name))].join(", ")}): a trade is with one team.`);
    partnerRaw = holders[0]![0];
  } else throw new AnalysisError("A trade search needs the other team: pass partner (its name or team key).");
  if (!partnerRaw!.players.length) return { found: true, analyzed: false, note: `${partnerRaw!.team_name} has no players on the roster, so there is no trade to analyse.` };
  const partner = partnerRaw!;

  // Yahoo's rank and % rostered for both sides, for the note on how the deal may look to the league.
  const both = await d.reads.withRanks(a.league_key, [...meRaw.players, ...partner.players]);
  const ranked = new Map(both.map((p) => [p.player_key, p]));
  const mine = meRaw.players.map((p) => refOf(ranked.get(p.player_key) ?? p));
  const theirs = partner.players.map((p) => refOf(ranked.get(p.player_key) ?? p));

  for (const x of a.return_dates ?? []) {
    const hit = onRoster(x.name, mine, snapshot) ?? onRoster(x.name, theirs, snapshot);
    if (!hit) throw new AnalysisError(`"${x.name}" is not on your roster or ${partner.team_name}'s.`);
    hit.return_date = x.return_date;
  }

  // The players named, as each roster has them (Yahoo's name, positions, injury, rank). A name on neither roster goes in as
  // typed: the calculator then asks which player (#113) or says whose roster he is on.
  const pick = (names: string[], roster: PlayerRef[]) => names.map((n) => onRoster(n, roster, snapshot) ?? { name: n });
  const giveRefs = pick(give, mine), getRefs = pick(get, theirs);

  const trade: AnyObj = {
    ...(giveRefs.length ? { give: giveRefs } : {}), ...(getRefs.length ? { get: getRefs } : {}),
    ...(a.search ? { search: true } : {}), ...(a.max_players ? { max_players: a.max_players } : {}), ...(a.top ? { top: a.top } : {}),
    ...(a.punt?.length ? { punt: a.punt } : {}), ...(a.include_low_confidence ? { include_low_confidence: true } : {}),
    ...(a.horizon ? { horizon: a.horizon } : {}), ...(a.horizon_weeks ? { horizon_weeks: a.horizon_weeks } : {}),
    ...(a.weeks ? { weeks: a.weeks } : {}),
  };
  let request: AnalyzeInput;
  if (roto) {
    const totals = await d.reads.rotoTotals(a.league_key);
    const byKey = new Map(teams.map((t) => [t.team_key, t]));
    const standings = totals.map((t) => {
      const r = byKey.get(t.team_key);
      if (t.team_key === a.team_key) return { team: t.team, me: true, totals: t.totals };
      return { team: t.team, totals: t.totals, roster: t.team_key === partner.team_key ? theirs : (r?.players ?? []).map(refOf) };
    });
    if (!standings.some((s) => s.me)) throw new AnalysisError("Your team is not in this league's standings.");
    request = { league: { ...league, standings } as AnalyzeInput["league"], roster: mine, as_of: d.today, team_name: meRaw.team_name,
      trade: { ...trade, partner: totals.find((t) => t.team_key === partner.team_key)?.team ?? partner.team_name } } as AnalyzeInput;
  } else {
    // Issue #226: every other team's roster and the user's remaining schedule, so the trade is judged against the real league.
    const others = teams.filter((t) => t.team_key !== a.team_key);
    const dup = (n: string) => others.filter((t) => t.team_name === n).length > 1;
    const label = new Map(others.map((t) => [t.team_key, dup(t.team_name) ? `${t.team_name} (${t.team_key})` : t.team_name]));
    const league_rosters = others.map((t) => ({ team: label.get(t.team_key)!, ...(t.team_key === partner.team_key ? { partner: true, roster: theirs } : { roster: t.players.map(refOf) }) }));
    const schedule = (remaining ?? []).filter((w) => w.opponent_team_key && label.has(w.opponent_team_key)).map((w) => ({ week_start: w.week_start, opponent: label.get(w.opponent_team_key!)! }));
    request = { league: league as AnalyzeInput["league"], roster: mine, as_of: d.today, team_name: meRaw.team_name,
      trade: { ...trade, other_roster: theirs, league_rosters, ...(schedule.length ? { schedule } : {}) } } as AnalyzeInput;
  }

  const out = finishOut(runEngine(request, snapshot), snapshot, bundled, d.today);
  return { found: true, partner: partner.team_name, ...trimmed(out, a.cards === true), notes,
    read: { today: d.today, format: league.format ?? "h2h", your_players: mine.length, partner_players: theirs.length, give: giveRefs.map((r) => r.name), get: getRefs.map((r) => r.name) } };
}

/**
 * The result cut to what Claude needs to explain it (results count toward the user's usage): the shared trim (no card data, no
 * names that matched), then only the trade, the warnings and the data's age. A search keeps the value basis of the players in an
 * offer only (an evaluation already gives only the players in the trade). With `cards`, the card comes back as HTML.
 */
export function trimmed(out: AnyObj, cards: boolean): AnyObj {
  const all = trimResult(out);
  const t: AnyObj = { ...(all.trade ?? {}) };
  if (Array.isArray(t.names)) { const odd = t.names.filter((n: AnyObj) => n?.status !== "matched"); if (odd.length) t.names = odd; else delete t.names; }
  if (t.mode === "search" && t.players_basis) {
    const named = new Set<string>();
    for (const o of [...(t.offers ?? []), ...(t.near_misses ?? [])]) for (const s of [o.give, o.get]) if (typeof s === "string") for (const n of s.split(" + ")) named.add(n);
    t.players_basis = Object.fromEntries(Object.entries(t.players_basis as AnyObj).filter(([k]) => named.has(k)));
  }
  const res: AnyObj = { analysis: { trade: t, ...(all.warnings?.length ? { warnings: all.warnings } : {}), ...(all.stale_data ? { stale_data: all.stale_data } : {}), ...(all.snapshot ? { snapshot: all.snapshot } : {}) } };
  if (cards) { const c = renderCards(out); if (c.trade) res.cards_html = { trade: c.trade }; }
  return res;
}
