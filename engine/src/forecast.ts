import type { CategoryStatus } from "./catstatus";

/**
 * Issue #273 (Daniel's waiver flow, Dec 21): forecast each category of this matchup first, then stream for the ones that can
 * still be flipped. Each category is put in one bucket by its win chance, and given a streaming priority:
 *
 * - likely win (LIKELY_WIN or more): hold it; low priority unless the opponent's best pickups could make it close.
 * - close (between LIKELY_LOSS and LIKELY_WIN): up in the air, so streaming can change the result; high priority.
 * - likely loss (under LIKELY_LOSS): low priority unless your best pickups can bring it back into the close band.
 * - won / lost: decided (catstatus.ts), nothing changes it; low priority.
 *
 * The buckets are for display and for where to look; the moves themselves are ranked on the change in expected categories won
 * (the sum of each category's win chance), which already weighs a steals specialist's FG% or turnover cost.
 */
export const LIKELY_WIN = 70, LIKELY_LOSS = 30;

export type ForecastLabel = "won" | "lost" | "likely_win" | "close" | "likely_loss";
export type StreamingPriority = "high" | "medium" | "low";

export interface ForecastRow {
  category: string;
  forecast: ForecastLabel;
  priority: StreamingPriority;
  /** Your chance to win it now, whole percent. */
  win_pct: number;
  /** Why this priority, as a short code: close, reachable (adds can bring it back), at_risk (the opponent's adds could make it close), safe, out_of_reach, decided. */
  why: "close" | "reachable" | "at_risk" | "safe" | "out_of_reach" | "decided";
  /** Each side's expected final total (catstatus `projected`), and attempts for a percentage category. */
  projected?: { you: number; opponent: number };
  attempts?: { you: number; opponent: number };
}

export interface MatchupForecast {
  categories: ForecastRow[];
  /** The categories streaming should target: high priority first, then medium, closest to even first within each. */
  targets: string[];
  /** Categories you are likely to win or have won. */
  likely_wins: number;
  /** More categories to flip, from close or likely loss, to win most of them (each-category leagues: to be ahead on the night). */
  flips_needed: number;
  total: number;
}

export function forecastOf(s: Pick<CategoryStatus, "status" | "win_pct" | "decided_for">): ForecastLabel {
  if (s.status === "decided") return s.decided_for === "you" ? "won" : "lost";
  if (s.win_pct >= LIKELY_WIN) return "likely_win";
  if (s.win_pct <= LIKELY_LOSS) return "likely_loss";
  return "close";
}

/**
 * The streaming priority of a category. `reach_pct` (catstatus): your chance after the best pickups of the side behind: yours
 * when you trail (can your adds bring it back to close?), the opponent's when you lead (can his adds make it close?).
 */
export function priorityOf(s: Pick<CategoryStatus, "status" | "win_pct" | "decided_for" | "reach_pct">): { priority: StreamingPriority; why: ForecastRow["why"] } {
  const f = forecastOf(s);
  if (f === "won" || f === "lost") return { priority: "low", why: "decided" };
  if (f === "close") return { priority: "high", why: "close" };
  if (f === "likely_loss") return s.reach_pct !== undefined && s.reach_pct > LIKELY_LOSS ? { priority: "medium", why: "reachable" } : { priority: "low", why: "out_of_reach" };
  return s.reach_pct !== undefined && s.reach_pct < LIKELY_WIN ? { priority: "medium", why: "at_risk" } : { priority: "low", why: "safe" };
}

const RANK: Record<StreamingPriority, number> = { high: 0, medium: 1, low: 2 };

/** The forecast table for this matchup, in the order given (the league's category order). */
export function buildForecast(status: CategoryStatus[]): MatchupForecast {
  const categories = status.map((s): ForecastRow => {
    const p = priorityOf(s);
    return { category: s.category, forecast: forecastOf(s), ...p, win_pct: s.win_pct, ...(s.projected ? { projected: s.projected } : {}), ...(s.attempts ? { attempts: s.attempts } : {}) };
  });
  const likely = categories.filter((c) => c.forecast === "won" || c.forecast === "likely_win").length;
  const total = categories.length;
  return {
    categories, targets: targetOrder(categories).filter((c) => c.priority !== "low").map((c) => c.category),
    likely_wins: likely, flips_needed: Math.max(0, Math.floor(total / 2) + 1 - likely), total,
  };
}

/** Categories by streaming priority, then by how close to even they are. */
export function targetOrder<T extends { priority: StreamingPriority; win_pct: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => RANK[a.priority] - RANK[b.priority] || Math.abs(a.win_pct - 50) - Math.abs(b.win_pct - 50));
}

/** Points of win chance a category must move to count as a gain or a cost of a move. */
export const TRADE_OFF_POINTS = 2;

export interface TradeOffs {
  /** Categories whose win chance goes up by TRADE_OFF_POINTS or more, biggest first. */
  gains: string[];
  /** Categories whose win chance goes down by TRADE_OFF_POINTS or more, biggest first (the price of the move). */
  costs: string[];
  /** The gains that are streaming targets (high or medium priority). */
  targets_hit: string[];
}

/** A move's trade-offs from its per-category win chances [before, after]. */
export function tradeOffs(pct: Record<string, [number, number]> | undefined, targets: string[]): TradeOffs | undefined {
  if (!pct) return undefined;
  const moved = Object.entries(pct).map(([k, [a, b]]) => ({ k, d: b - a }));
  const gains = moved.filter((x) => x.d >= TRADE_OFF_POINTS).sort((a, b) => b.d - a.d).map((x) => x.k);
  const costs = moved.filter((x) => x.d <= -TRADE_OFF_POINTS).sort((a, b) => a.d - b.d).map((x) => x.k);
  return { gains, costs, targets_hit: gains.filter((k) => targets.includes(k)) };
}

/**
 * The forecast after a set of moves: the same buckets on the new win chances. Priorities after the moves have no reach test
 * (that needs the pickups left), so a likely loss or a likely win is low priority and only close categories stay high.
 */
export function reforecast(before: MatchupForecast, after: Record<string, number>): ForecastRow[] {
  return before.categories.map((row) => {
    if (row.forecast === "won" || row.forecast === "lost" || after[row.category] === undefined) return row;
    const win_pct = after[row.category]!;
    const s = { status: "in_play" as const, win_pct };
    const { projected: _p, attempts: _a, ...rest } = row;
    return { ...rest, win_pct, forecast: forecastOf(s), ...priorityOf(s) };
  });
}

/** ANA-273: the streaming plan over the live moves, step by step, each step re-forecast (from daily.ts's `stream_plan`). */
export interface WaiverStreamingPlan {
  steps: {
    add: string; drop: string | null;
    /** When to make it ("Do after tonight's games"), and the day it is due by. */
    when: string; date: string;
    /** A step made after today: the player may be gone by then. */
    provisional?: true;
    /** With this step and the ones before it: expected categories won and week win chance, and this step's change. */
    expected_categories?: number; delta_categories?: number; week_win_pct: number; delta_points: number;
    /** The categories this step moves by TRADE_OFF_POINTS or more, up and down. */
    gains: string[]; costs: string[];
  }[];
  adds_used: number; adds_left?: number;
  before: { week_win_pct: number; expected_categories?: number };
  after: { week_win_pct: number; expected_categories?: number };
  /** The forecast once every step is made. */
  forecast_after?: ForecastRow[];
  /** A second streaming spot does better within the same adds: its result and moves (in date order). */
  two_spots?: { week_win_pct: number; expected_categories?: number; adds_used: number; moves: { add: string; drop: string | null; date: string }[] };
}

type PlanLike = {
  adds_left?: number; adds_used: number; no_moves_week_win_pct: number; plan_week_win_pct: number;
  each?: { no_moves: number; plan: number };
  steps: { add: string; drop: string | null; date: string; week_win_pct: number; delta_points: number; timing: { text: string }; provisional?: true; expected_categories?: number; delta_categories?: number; categories_pct?: Record<string, [number, number]> }[];
  spots?: { spots: number; adds_used: number; week_win_pct: number; expected_categories?: number; moves: { add: string; drop: string | null; date: string }[] }[];
};

/** Expected categories a second spot must add over one to be shown. */
export const TWO_SPOTS_MIN = 0.05;

/** The waiver's streaming plan from a plan re-run, with `forecast` re-forecast after the last step. Undefined with no steps. */
export function waiverPlanOf(p: PlanLike | undefined, forecast?: MatchupForecast): WaiverStreamingPlan | undefined {
  if (!p || p.steps.length === 0) return undefined;
  const steps = p.steps.map((s) => {
    const t = tradeOffs(s.categories_pct, []);
    return {
      add: s.add, drop: s.drop, when: s.timing.text, date: s.date, ...(s.provisional ? { provisional: true as const } : {}),
      ...(s.expected_categories !== undefined ? { expected_categories: s.expected_categories, delta_categories: s.delta_categories! } : {}),
      week_win_pct: s.week_win_pct, delta_points: s.delta_points, gains: t?.gains ?? [], costs: t?.costs ?? [],
    };
  });
  const last = p.steps[p.steps.length - 1]!.categories_pct;
  const one = p.spots?.find((x) => x.spots === 1), two = p.spots?.find((x) => x.spots === 2);
  const better = one && two && (two.expected_categories !== undefined && one.expected_categories !== undefined
    ? two.expected_categories - one.expected_categories >= TWO_SPOTS_MIN : two.week_win_pct > one.week_win_pct);
  return {
    steps, adds_used: p.adds_used, ...(p.adds_left !== undefined ? { adds_left: p.adds_left } : {}),
    before: { week_win_pct: p.no_moves_week_win_pct, ...(p.each ? { expected_categories: p.each.no_moves } : {}) },
    after: { week_win_pct: p.plan_week_win_pct, ...(p.each ? { expected_categories: p.each.plan } : {}) },
    ...(forecast && last ? { forecast_after: reforecast(forecast, Object.fromEntries(Object.entries(last).map(([k, v]) => [k, v[1]]))) } : {}),
    ...(better ? { two_spots: { week_win_pct: two!.week_win_pct, ...(two!.expected_categories !== undefined ? { expected_categories: two!.expected_categories } : {}), adds_used: two!.adds_used, moves: two!.moves.map((m) => ({ add: m.add, drop: m.drop, date: m.date })) } } : {}),
  };
}
