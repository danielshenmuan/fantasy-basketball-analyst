/**
 * Issue #168: what every one-call Yahoo analysis shares (matchup, team check, waiver, trade, outlook). The connector reads Yahoo,
 * builds the calculator's request itself, runs it here and trims the answer: Claude never retypes data and never does the math.
 */
import { analyzeLeague, type AnalyzeInput, type PlayerRef } from "../analyze";
import { renderMatchupCard, renderTeamCheckCard, renderTradeCard, type MatchupCard, type TeamCheckCard, type TradeCard } from "../card";
import { renderLineupCard, type LineupCard } from "../card-lineup";
import { renderOutlookCard, type OutlookCard } from "../card-outlook";
import { renderRotoTradeCard, renderRotoWaiverCard, type RotoTradeCard, type RotoWaiverCard } from "../card-roto";
import { renderRotoStandingsCard, type RotoStandingsCard } from "../card-standings";
import { renderStreamingCard, type StreamingCard } from "../card-streaming";
import { renderWaiverCard, type WaiverCard } from "../card-waiver";
import type { ScheduleSource } from "../schedule";
import { resolvePlayer, type Snapshot } from "../snapshot";
import { markBundled, markStale } from "../stale";
import type { YahooPlayer } from "./vendor/reader";
import { toPlayerRef } from "./map";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

/** A problem with the request or the league, not with reading Yahoo: the message is shown as it is. */
export class AnalysisError extends Error {}

/** What every run needs besides Yahoo: the NBA schedule, the data file and today (US Eastern). Tests inject them. */
export interface RunDeps {
  schedule: ScheduleSource;
  snapshot: () => Promise<{ snapshot: Snapshot; bundled: boolean }>;
  today: string;
}

export const addDays = (d: string, n: number) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string): string[] => { const out: string[] = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; };

/** What the user said about one player: never read from Yahoo, so it comes in by name. */
export interface Said { name: string; side?: "you" | "opponent"; plays?: boolean; return_date?: string }

/** Puts the user's answers on the rosters as read. A name that is on neither roster stops the run. */
export function applySaid(said: Said[], mine: PlayerRef[], theirs: PlayerRef[], snapshot: Snapshot): void {
  const idOf = (n: string) => { const h = resolvePlayer(n, snapshot.players); return h.status === "matched" ? h.player.id : null; };
  for (const x of said) {
    const id = idOf(x.name);
    const hit = [...(x.side === "opponent" ? [] : mine), ...(x.side === "you" ? [] : theirs)]
      .find((p) => p.name.toLowerCase() === x.name.toLowerCase() || (id !== null && idOf(p.name) === id));
    if (!hit) throw new AnalysisError(`"${x.name}" is not on ${x.side === "you" ? "your roster" : x.side === "opponent" ? "the opponent's roster" : theirs.length ? "either roster" : "your roster"}.`);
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

/** The calculator's player entry: only what it reads, with the host's positions. */
export function refOf(p: YahooPlayer): PlayerRef {
  const r = toPlayerRef(p);
  const out: PlayerRef = { name: r.name };
  if (r.positions) out.positions = r.positions;
  if (r.status === "IL") out.status = "IL";
  if (r.injury) out.injury = r.injury;
  return out;
}

/** Runs the calculator on a request built in code. Its refusals (a missing position, an unknown category) are shown as they are. */
export function runEngine(request: AnalyzeInput, snapshot: Snapshot): AnyObj {
  // ANA-206: every Yahoo-linked call read each player's live status from Yahoo, so Yahoo's status wins (no tag = healthy).
  try { return analyzeLeague({ ...request, host_status: true }, snapshot) as AnyObj; } catch (e) { throw new AnalysisError(e instanceof Error ? e.message : String(e)); }
}

/** Old data and the bundled copy, said on the result and its cards. */
export function finishOut(out: AnyObj, snapshot: Snapshot, bundled: boolean, today: string): AnyObj {
  markStale(out as never, snapshot, today);
  if (bundled) markBundled(out as never, snapshot);
  return out;
}

/**
 * Every card in a result, drawn as HTML. Cards come back in the answer, never as files: Yahoo's terms do not allow storing its
 * data. Keys: team_check, standings, matchup, lineup, streaming, trade, waiver, outlook.
 */
export function renderCards(out: AnyObj): Record<string, string> {
  const c: Record<string, string> = {};
  if (out.team_card) c.team_check = renderTeamCheckCard(out.team_card as TeamCheckCard);
  if (out.standings_card) c.standings = renderRotoStandingsCard(out.standings_card as RotoStandingsCard);
  const m = out.matchup as AnyObj | undefined;
  if (m?.card) c.matchup = renderMatchupCard(m.card as MatchupCard);
  if (m?.lineup_card) c.lineup = renderLineupCard(m.lineup_card as LineupCard);
  const stream = (m?.streaming_card ?? out.waiver?.streaming_card) as StreamingCard | undefined;
  if (stream) c.streaming = renderStreamingCard(stream);
  const t = out.trade?.card as TradeCard | RotoTradeCard | undefined;
  if (t) c.trade = t.kind === "roto-trade" ? renderRotoTradeCard(t as RotoTradeCard) : renderTradeCard(t as TradeCard);
  const w = out.waiver?.card as WaiverCard | RotoWaiverCard | undefined;
  if (w) c.waiver = w.kind === "roto-waiver" ? renderRotoWaiverCard(w as RotoWaiverCard) : renderWaiverCard(w as WaiverCard);
  if (out.outlook?.card) c.outlook = renderOutlookCard(out.outlook.card as OutlookCard);
  return c;
}

const r2 = (x: unknown) => (typeof x === "number" ? Math.round(x * 100) / 100 : x);
const CARD_KEYS = ["team_card", "standings_card", "card", "lineup_card", "streaming_card"];

/**
 * The result cut to what Claude needs to explain it (results count toward the user's usage): no card data (the cards come as
 * HTML, and the same numbers are in the result), no names that matched, no raw per-category totals (`ranking` has them
 * rounded), no candidate pool; each player keeps his status, confidence, per-category values (2 decimals, to say who drives a
 * category), his note, and the basis lines the skills say out loud (a minutes change, a missed season). Warnings, assumptions,
 * `percentile_basis` and every number the skills quote stay as they are.
 */
export function trimResult(out: AnyObj): AnyObj {
  const t: AnyObj = { ...out };
  for (const k of CARD_KEYS) delete t[k];
  delete t.categories; delete t.pool;
  if (Array.isArray(t.names)) {
    const odd = t.names.filter((n: AnyObj) => n?.status !== "matched");
    if (odd.length) t.names = odd; else delete t.names;
  }
  if (Array.isArray(t.players)) t.players = t.players.map((p: AnyObj) => {
    const q: AnyObj = { name: p.name, status: p.status };
    if (p.counted !== undefined) q.counted = p.counted;
    if (p.confidence !== undefined) q.confidence = p.confidence;
    if (p.z && typeof p.z === "object") q.z = Object.fromEntries(Object.entries(p.z).map(([k, v]) => [k, r2(v)]));
    if (p.note) q.note = p.note;
    for (const k of ["role_change", "missed_season"]) if (p.basis?.[k] !== undefined) q[k] = p.basis[k];
    return q;
  });
  for (const k of ["matchup", "trade", "waiver", "outlook"]) if (t[k] && typeof t[k] === "object") {
    const s: AnyObj = { ...t[k] };
    for (const c of CARD_KEYS) delete s[c];
    t[k] = s;
  }
  return t;
}
