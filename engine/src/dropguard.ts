import { addDays } from "./availability";
import { evaluateTrade, type Entry, type MoveEnv } from "./moves";
import type { Snapshot } from "./snapshot";

/**
 * Issue #58: who a streaming move may drop, and what the drop costs after this matchup.
 *
 * A streaming move is scored on this matchup only, so on its own it would drop anyone, a star included. Two guards:
 * - The rule: a player may be dropped for a streamer only when his rest-of-season value (the engine's ranking value on the
 *   rest-of-season basis, issue #45) is at most the streamer's plus DROP_MARGIN. `stream.keep` names players never dropped;
 *   `stream.droppable`, when given, names the only players who may be (the rule then does not apply).
 * - The cost: each move with a drop carries what losing that player costs every week for the rest of the season, the streamer kept
 *   in his place: the change in week win chance (one-win and points leagues) or expected categories won (each-category leagues)
 *   against typical opponents, on rest-of-season form, over the weeks after this matchup.
 *
 * DROP_MARGIN (docs/streaming-plan.md, "Drop candidates"; scripts/drop-margin-measure.ts): on the 2026-12-04 snapshot, 1,560
 * (roster player, free agent) pairs from drafted 12-team leagues. Up to a value gap of 1.5 the drop cost stays flat at the level of
 * near-equal pairs (median 2 points of week win chance, 0.07 categories a week: noise and roster fit); above it the cost climbs
 * with the gap (2.8 points at 1.5-2, 4.0 at 2.5-3, 4.9 at 3-4; 0.10, 0.14, 0.17 categories).
 */
export const DROP_MARGIN = 1.5;

export interface DropCost {
  /** Change in week win chance a week for the rest of the season, in points (negative: a cost). */
  week_win_points: number;
  /** Each-category leagues: change in expected categories won a week. */
  delta_categories?: number;
  /** "costs 0.4 categories a week for the rest of the season", "costs 2.1 points of week win chance a week for the rest of the season". */
  text: string;
}

export interface DropGuard {
  /** Rest-of-season value (internal ranking only; never shown). */
  value(id: number): number | undefined;
  /** What dropping `dropId` for `addId` costs a week for the rest of the season. Undefined when either is not valued. */
  cost(dropId: number, addId: number): DropCost | undefined;
}

/** The text of a drop cost, on the league's unit. */
export function dropCostText(c: { week_win_points: number; delta_categories?: number }): string {
  if (c.delta_categories !== undefined) {
    const x = -c.delta_categories;
    return x < 0.05 ? "costs nothing measurable for the rest of the season" : `costs ${x.toFixed(1)} categories a week for the rest of the season`;
  }
  const x = -c.week_win_points;
  return x < 0.5 ? "costs nothing measurable for the rest of the season" : `costs ${x.toFixed(1)} points of week win chance a week for the rest of the season`;
}

/** The guard over a rest-of-season move environment (`env`, typical opponents) and your roster valued on it. */
export function dropGuard(env: MoveEnv, roster: Entry[], estimated: Map<number, Entry>): DropGuard {
  const cache = new Map<string, DropCost | undefined>();
  return {
    value: (id) => estimated.get(id)?.value,
    cost(dropId, addId) {
      const k = `${dropId}:${addId}`;
      if (cache.has(k)) return cache.get(k);
      const d = roster.find((x) => x.id === dropId), a = estimated.get(addId);
      let out: DropCost | undefined;
      if (d && a) {
        const r = evaluateTrade(roster, [d], [a], env);
        const pts = Math.round((r.after.weekWin - r.before.weekWin) * 1000) / 10;
        const cats = r.after.each && r.before.each ? Math.round((r.after.each.score - r.before.each.score) * 100) / 100 : undefined;
        const c = { week_win_points: pts, ...(cats !== undefined ? { delta_categories: cats } : {}) };
        out = { ...c, text: dropCostText(c) };
      }
      cache.set(k, out);
      return out;
    },
  };
}

/**
 * The snapshot as seen from the day after this matchup ends: move environments built on it cover the weeks after the matchup
 * (their real schedule, with daily lineups where the league sets them), the "rest of the season" a drop is felt over.
 */
export const afterMatchup = (snapshot: Snapshot, periodEnd: string): Snapshot => ({ ...snapshot, generated_at: `${addDays(periodEnd, 1)}T12:00:00Z` });

/** Simulated weeks for a drop cost: enough for a steady difference (one seed for both rosters), a fraction of a waiver run. */
export const DROP_COST_WEEKS = 2000;
