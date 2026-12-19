/**
 * Veto-risk note (issue #50): how a trade looks to other managers, by the two numbers they see on the host, overall rank and
 * percent rostered. It is information only: it never blocks, filters or re-orders a trade, and no simulated number depends on it.
 *
 * The thresholds are a heuristic for how lopsided a deal looks, set from the gap distribution of the one-for-one offers the
 * trade search produces (see docs/trade-veto-note.md). There are no veto outcomes to measure, so they are not a veto rate.
 */
import { resolvePlayer } from "./snapshot";

/** How the league reviews trades, as read from the host's settings page. */
export type TradeReview = "league_vote" | "commissioner" | "none";

/** A player as other managers see him on the host. */
export interface LookPlayer { id: number; name: string; /** Host overall rank, when read with the rosters. */ hostRank?: number; /** Host percent rostered, 0-100. */ pctRostered?: number; /** Rank by the engine's own player value (1 = best). Absent where the engine has no single player value (roto). */ engineRank?: number }

export interface VetoPlayer { name: string; rank?: number; pct_rostered?: number }
export interface VetoNote {
  /** "host": the host's overall rank for every player compared; "engine": the engine's value rank (a host rank was missing); "none": no rank to compare (percent rostered only). */
  rank_source: "host" | "engine" | "none";
  /** "one_for_one": the two players. "best_player": the best-ranked player on each side (two-for-one and larger). */
  basis: "one_for_one" | "best_player";
  you_give: VetoPlayer;
  you_get: VetoPlayer;
  /** Worse rank divided by better rank, and their difference (absent without ranks). */
  rank_ratio?: number;
  rank_gap?: number;
  /** Points of percent rostered between the two, when the host showed it for both. */
  rostered_gap?: number;
  /** The league's trade review as given; "unknown" when the league card does not say. */
  trade_review: TradeReview | "unknown";
  /** One plain sentence to relay as it is. */
  text: string;
}

/**
 * Thresholds (docs/trade-veto-note.md). A pair looks lopsided when the worse rank is at least RANK_RATIO times the better one and
 * at least RANK_GAP places below it, or when percent rostered is ROSTERED_GAP points or more apart.
 */
export const VETO_RANK_RATIO = 4;
export const VETO_RANK_GAP = 80;
export const VETO_ROSTERED_GAP = 50;

const ord = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!); };

/** The sentence after the comparison: who may veto, by the league's trade review (a general caution when it is not known). */
export function reviewLine(review?: TradeReview | "unknown", several = false): string {
  const it = several ? "such a trade" : "it";
  return review === "league_vote" ? `Leagues that vote on trades may veto ${it}.` : review === "commissioner" ? `A commissioner who reviews trades may veto ${it}.` : "In leagues that review trades, deals that look this uneven can be vetoed.";
}

/** Rank ratio and gap between two ranks (1 = best). The ratio is exact; the note rounds it to one decimal. */
export function rankGap(a: number, b: number): { ratio: number; gap: number } {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  return { ratio: hi / Math.max(1, lo), gap: hi - lo };
}

/**
 * The note for a trade, or undefined when the two sides do not look lopsided or the league has no trade review. `give` and `get`
 * are the players moved, as other managers see them.
 */
export function vetoNote(give: LookPlayer[], get: LookPlayer[], review?: TradeReview): VetoNote | undefined {
  if (review === "none" || give.length === 0 || get.length === 0) return undefined;
  const all = [...give, ...get];
  const source = all.every((p) => p.hostRank !== undefined) ? "host" as const : all.every((p) => p.engineRank !== undefined) ? "engine" as const : "none" as const;
  const rankOf = (p: LookPlayer) => (source === "host" ? p.hostRank : source === "engine" ? p.engineRank : undefined);
  // The best player on each side: by rank, else by percent rostered.
  const key = (p: LookPlayer) => rankOf(p) ?? (p.pctRostered !== undefined ? 101 - p.pctRostered : 1e9);
  const best = (ps: LookPlayer[]) => ps.reduce((b, p) => (key(p) < key(b) ? p : b));
  const g = best(give), r = best(get);
  const rg = rankOf(g), rr = rankOf(r);
  const ranks = rg !== undefined && rr !== undefined ? rankGap(rg, rr) : undefined;
  const rostered = g.pctRostered !== undefined && r.pctRostered !== undefined ? Math.round(Math.abs(g.pctRostered - r.pctRostered)) : undefined;
  const lopsided = (ranks !== undefined && ranks.ratio >= VETO_RANK_RATIO && ranks.gap >= VETO_RANK_GAP) || (rostered !== undefined && rostered >= VETO_ROSTERED_GAP);
  if (!lopsided) return undefined;
  const vp = (p: LookPlayer): VetoPlayer => ({ name: p.name, ...(rankOf(p) !== undefined ? { rank: rankOf(p) } : {}), ...(p.pctRostered !== undefined ? { pct_rostered: Math.round(p.pctRostered) } : {}) });
  const basis = give.length === 1 && get.length === 1 ? "one_for_one" as const : "best_player" as const;
  const by = source === "engine" ? " (ranks by this model's player value)" : "";
  const desc = (p: LookPlayer) => {
    const parts = [...(rankOf(p) !== undefined ? [`ranked ${ord(rankOf(p)!)}`] : []), ...(p.pctRostered !== undefined ? [`${Math.round(p.pctRostered)}% rostered`] : [])];
    return `${p.name} is ${parts.join(" and ")}`;
  };
  const lead = basis === "one_for_one" ? "This" : "Comparing the best player on each side, this";
  const reviewed = reviewLine(review);
  const text = `${lead} may look lopsided to your league: ${desc(g)}, ${desc(r)}${by}. ${reviewed}`;
  return {
    rank_source: source, basis, you_give: vp(g), you_get: vp(r), ...(ranks ? { rank_ratio: Math.round(ranks.ratio * 10) / 10, rank_gap: ranks.gap } : {}),
    ...(rostered !== undefined ? { rostered_gap: rostered } : {}), trade_review: review ?? "unknown", text,
  };
}

/** What the host shows for a player, read with the rosters. */
export interface HostLook { rank?: number; pct_rostered?: number }

/**
 * `estimated`: every player the engine valued (null where it has no single player value, as in roto: then only the host's rank
 * and percent rostered are compared).
 * Everything needed to describe players as other managers see them: the host's rank and percent rostered from any of the
 * given lists (matched by name), and the engine's value rank among every player it estimated.
 */
export function looker(
  estimated: Map<number, { value: number }> | null, lists: ({ name: string } & HostLook)[][], snapshotPlayers: Parameters<typeof resolvePlayer>[1],
): (e: { id: number; name: string }) => LookPlayer {
  const order = estimated ? [...estimated.entries()].sort((a, b) => b[1].value - a[1].value) : [];
  const engine = new Map(order.map(([id], i) => [id, i + 1]));
  const host = new Map<number, HostLook>();
  for (const list of lists)
    for (const r of list) {
      if (r.rank === undefined && r.pct_rostered === undefined) continue;
      const hit = resolvePlayer(r.name, snapshotPlayers);
      if (hit.status !== "matched") continue;
      const h = host.get(hit.player.id) ?? {};
      host.set(hit.player.id, { rank: h.rank ?? r.rank, pct_rostered: h.pct_rostered ?? r.pct_rostered });
    }
  return (e) => {
    const h = host.get(e.id);
    return {
      id: e.id, name: e.name, ...(estimated ? { engineRank: engine.get(e.id) ?? order.length + 1 } : {}),
      ...(h?.rank !== undefined && h.rank > 0 ? { hostRank: h.rank } : {}), ...(h?.pct_rostered !== undefined ? { pctRostered: h.pct_rostered } : {}),
    };
  };
}

/** Issue #227: a traded player as the league sees him on Yahoo, beside this model's rank. */
export interface MarketPlayer { name: string; /** Yahoo percent rostered, 0-100. */ pct_rostered?: number; /** Yahoo overall rank. */ yahoo_rank?: number; /** Rank by this model's player value (1 = best). */ our_rank?: number }
export interface Market {
  give: MarketPlayer[]; get: MarketPlayer[];
  /**
   * Which side the other owner may favour, by Yahoo percent rostered (the best-rostered player on each side): "them" (they get
   * the more-rostered player), "you" (you get him: they may not accept), "even". Absent when a player has no percent rostered.
   */
  leans?: "them" | "you" | "even";
  /** Points of percent rostered between the best player on each side. */
  rostered_gap?: number;
  /** One plain sentence to relay as it is. Absent with `leans`. */
  text?: string;
}

/**
 * Issue #227 (Daniel, Dec 18): whether the other owner would accept is judged by Yahoo ownership more than by this model's rank,
 * since owners see players as Yahoo shows them. Ownership only describes how the deal may look to them: it never changes a
 * value, a score or which offers are listed.
 */
export function tradeMarket(give: LookPlayer[], get: LookPlayer[]): Market | undefined {
  if (give.length === 0 || get.length === 0) return undefined;
  const mp = (p: LookPlayer): MarketPlayer => ({ name: p.name, ...(p.pctRostered !== undefined ? { pct_rostered: Math.round(p.pctRostered) } : {}), ...(p.hostRank !== undefined ? { yahoo_rank: p.hostRank } : {}), ...(p.engineRank !== undefined ? { our_rank: p.engineRank } : {}) });
  const out: Market = { give: give.map(mp), get: get.map(mp) };
  if (![...out.give, ...out.get].every((p) => p.pct_rostered !== undefined)) return out;
  const best = (ps: MarketPlayer[]) => ps.reduce((b, p) => (p.pct_rostered! > b.pct_rostered! ? p : b));
  const g = best(out.give), r = best(out.get);
  const gap = Math.abs(g.pct_rostered! - r.pct_rostered!);
  out.leans = g.pct_rostered! > r.pct_rostered! ? "them" : g.pct_rostered! < r.pct_rostered! ? "you" : "even";
  out.rostered_gap = gap;
  const list = (ps: MarketPlayer[]) => ps.map((p) => `${p.name} (${p.pct_rostered}%)`).join(", ");
  const lead = `By Yahoo % rostered, how the other owner sees players: you give ${list(out.give)}, you get ${list(out.get)}.`;
  const several = out.give.length > 1 || out.get.length > 1 ? " best-rostered" : "";
  out.text = `${lead} ${out.leans === "them" ? `They get the more-rostered${several} player (by ${gap} points), so it may appeal to them.`
    : out.leans === "you" ? `You get the more-rostered${several} player (by ${gap} points), so they may be slow to accept.`
    : `The${several} players are equally rostered.`}`;
  return out;
}
