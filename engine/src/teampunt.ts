import type { Band } from "./types";
import type { EachCategoryOut } from "./eachcat";

/**
 * Issue #98: team check with the user's stated punt. The overall numbers stay; beside them, the same team counted over the kept
 * categories only: their percentiles, their weekly win chances and expected categories won out of the kept count, and the active
 * players ranked on the kept categories alone (weakest first: who to drop under the punt). The punt is the user's stated choice,
 * never the analyst's.
 */
export interface TeamPuntView {
  punted: string[];
  kept: string[];
  /** The kept categories, strongest to weakest by percentile (simulated drafts). Absent with leaguemates (issue #210). */
  ranking?: { category: string; band: Band; percentile: number }[];
  /** With a weekly simulation: each kept category's win chance (whole percent), and in each-category leagues expected categories won a week over the kept ones. */
  week?: { categories_win_pct: Record<string, number>; expected_categories?: number; of: number };
  /** Nine-category team check: the active players by the sum of their category scores over the kept categories, weakest first. */
  players?: { name: string; value: number; overall: number; counted: boolean }[];
  /** Issue #99 with a punt: against a leaguemate (or typical team) drawn at random over the kept categories, and your rank by it among the leaguemates. */
  league?: { source: "leaguemates" | "simulated"; punted: string[]; expected_categories?: number; of: number; week_win_pct?: number; rank?: number };
}

interface Source {
  ranking: { category: string; band: Band; percentile: number }[];
  players?: { name: string; status: string; counted: boolean; z: Record<string, number> | null }[];
  matchup?: { categories: Record<string, number>; each_category?: EachCategoryOut };
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export function teamPuntView(o: Source, punted: string[], codes: readonly string[]): TeamPuntView {
  const kept = codes.filter((c) => !punted.includes(c));
  const view: TeamPuntView = { punted, kept, ranking: o.ranking.filter((r) => kept.includes(r.category)) };
  const m = o.matchup;
  if (m) {
    const categories_win_pct = Object.fromEntries(kept.filter((c) => c in m.categories).map((c) => [c, m.categories[c]!]));
    const ec = m.each_category;
    const expected = ec ? kept.reduce((t, c) => t + ((m.categories[c] ?? 0) + ec.tie_value * (ec.category_ties_pct[c] ?? 0)) / 100, 0) : undefined;
    view.week = { categories_win_pct, ...(expected !== undefined ? { expected_categories: r2(expected) } : {}), of: kept.length };
  }
  if (o.players) {
    view.players = o.players.filter((p) => p.status === "active" && p.z).map((p) => ({
      name: p.name, counted: p.counted,
      value: r2(kept.reduce((t, c) => t + (p.z![c] ?? 0), 0)),
      overall: r2(codes.reduce((t, c) => t + (p.z![c] ?? 0), 0)),
    })).sort((a, b) => a.value - b.value);
  }
  return view;
}

/** One card line: "Punting REB, BLK, FG%: 3.40 of 6 kept categories expected a week; rows show the kept categories." */
export function teamPuntLine(v: TeamPuntView): string {
  const e = v.league?.expected_categories ?? v.week?.expected_categories;
  return `Punting ${v.punted.join(", ")}: ${e !== undefined ? `${e.toFixed(2)} of ${v.kept.length} kept categories expected a week; ` : ""}rows show the ${v.kept.length} kept.`;
}
