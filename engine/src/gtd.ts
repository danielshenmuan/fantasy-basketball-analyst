import { gameWeights } from "./availability";
import type { DailyOutput } from "./daily";
import type { EachCategoryOut } from "./eachcat";
import { resolvePlayer, type Snapshot } from "./snapshot";

/**
 * Issue #76: a game-time decision. A player tagged GTD / DTD / Q is counted as playing; he is also scored as sitting (today in a
 * daily-lock league, his next game in a weekly one) by re-running the same matchup with him out that one day. Both numbers are
 * shown only when they differ by GTD_GAP expected category wins or more. In a daily league, when he has a game today, the
 * bench player who would start in his place gets one line: "If X is ruled out, start Y."
 * Applies to the matchup, the daily lineup card and the streaming card.
 * Issue #121: points leagues run the same check on the week win chance (whole percent, the daily-lineups number when there is a
 * daily section): "X GTD: 48% if he plays, 44% if he sits." Both numbers are shown when they differ by GTD_POINTS_GAP points or
 * more. Both runs use the same seed and simulated weeks, so the gap is not simulation noise; one point is within the rounding of
 * the two whole percents, so the bar is two.
 */
export const GTD_GAP = 0.2;
/** Issue #121: points leagues, in week win chance points (whole percent). */
export const GTD_POINTS_GAP = 2;
/** Issue #191: Yahoo's D (Doubtful) is a game-time decision too. P (Probable) is not: he is counted as playing with no check. */
export const GTD_TAGS = new Set(["GTD", "DTD", "Q", "QUESTIONABLE", "DAY-TO-DAY", "D", "DOUBTFUL"]);

export interface GtdCheck {
  name: string;
  /** The host's tag as read ("GTD"). */
  tag: string;
  /** The day he is scored as sitting: today (daily lineups) or his next game (weekly). */
  date: string;
  /** What `plays` and `sits` measure: expected categories won (category leagues) or week win chance in whole percent (points, issue #121). */
  measure: "categories" | "week_win_pct";
  /** Expected categories won if he plays and if he sits (each-category: as the league counts a tie; one-win: categories won outright). Points leagues: week win chance, whole percent. */
  plays: number;
  sits: number;
  /** True when plays - sits >= GTD_GAP (GTD_POINTS_GAP in points leagues): both numbers are shown. */
  show_both: boolean;
  /** Daily lineups: the bench player with a game that day who starts in his place. */
  backup?: string;
  /** The card lines, in order (empty: nothing to show). */
  lines: string[];
}

/** The matchup output fields the check reads (standard-nine and custom/points outputs). */
export interface GtdSource {
  categories: Record<string, number>;
  each_category?: EachCategoryOut;
  expected_points?: unknown;
  week_win_pct?: number;
  daily?: DailyOutput;
}

const isPoints = (o: GtdSource) => o.expected_points !== undefined || o.daily?.likely_final.expected_points !== undefined;

/** Issue #121: points leagues, the headline's week win chance (with daily lineups when there is a daily section). */
export function weekWinPct(o: GtdSource): number | undefined {
  if (!isPoints(o)) return undefined;
  return o.daily ? o.daily.baseline_week_win_pct : o.week_win_pct;
}

function measureOf(o: GtdSource): { measure: GtdCheck["measure"]; value: number } | undefined {
  const w = weekWinPct(o);
  if (w !== undefined) return { measure: "week_win_pct", value: w };
  const e = expectedWins(o);
  return e === undefined ? undefined : { measure: "categories", value: e };
}

/** Expected categories won, on the headline's model (daily lineups when there is a daily section). Undefined in points leagues. */
export function expectedWins(o: GtdSource): number | undefined {
  if (isPoints(o)) return undefined;
  const each = o.daily ? o.daily.each_category : o.each_category;
  if (each) return each.expected_categories_won;
  const pct = o.daily ? o.daily.categories_pct : o.categories;
  return pct ? Object.values(pct).reduce((t, x) => t + x / 100, 0) : undefined;
}

export interface GtdContext {
  roster: { name: string; injury?: string; status?: string }[];
  snapshot: Snapshot;
  asOf: string;
  /** First and last day of the matchup period; null start: no schedule (nothing to check). */
  weekStart: string | null;
  periodEnd: string;
  gamesFor: (team?: string) => number;
  /** True with daily lineups (a daily section): "today"; otherwise his next game. */
  daily: boolean;
  base: GtdSource;
  /** The same matchup with him out on `date` only (no streaming), for the comparison. */
  sitting: (name: string, date: string) => GtdSource;
}

export function gtdChecks(c: GtdContext): GtdCheck[] {
  if (!c.weekStart) return [];
  const base = measureOf(c.base);
  if (!base) return [];
  const { measure, value: plays } = base;
  const points = measure === "week_win_pct";
  const out: GtdCheck[] = [];
  for (const r of c.roster) {
    const tag = r.injury?.trim().toUpperCase();
    if (r.status === "IL" || !tag || !GTD_TAGS.has(tag)) continue;
    const hit = resolvePlayer(r.name, c.snapshot.players);
    if (hit.status !== "matched") continue;
    const team = hit.player.team;
    const from = c.asOf > c.weekStart ? c.asOf : c.weekStart;
    const games = gameWeights(c.snapshot, team, c.weekStart, c.gamesFor(team), undefined, c.periodEnd).games.map((g) => g.date).filter((d) => d >= from).sort();
    const date = c.daily ? (games.includes(c.asOf) ? c.asOf : undefined) : games[0];
    if (!date) continue;
    const alt = c.sitting(hit.player.name, date);
    const sits = measureOf(alt)?.value;
    if (sits === undefined) continue;
    const gap = plays - sits;
    const show = gap >= (points ? GTD_POINTS_GAP : GTD_GAP) - 1e-9;
    let backup: string | undefined;
    if (c.daily && c.base.daily && alt.daily) {
      const b = c.base.daily.lineup_by_day.find((x) => x.date === date), a = alt.daily.lineup_by_day.find((x) => x.date === date);
      if (b && a && b.starters.some((s) => s.name === hit.player.name)) {
        const before = new Set(b.starters.map((s) => s.name));
        backup = a.starters.map((s) => s.name).find((n) => !before.has(n) && b.bench_with_game.includes(n));
      }
    }
    const short = hit.player.name;
    const lines = [
      ...(show ? [points ? `${short} ${tag}: ${plays}% if he plays, ${sits}% if he sits.` : `${short} ${tag}: ${plays.toFixed(2)} if he plays, ${sits.toFixed(2)} if he sits.`] : []),
      ...(backup ? [`If ${short} is ruled out, start ${backup}.`] : []),
    ];
    out.push({ name: hit.player.name, tag, measure, date, plays: Math.round(plays * 100) / 100, sits: Math.round(sits * 100) / 100, show_both: show, ...(backup ? { backup } : {}), lines });
  }
  return out;
}
