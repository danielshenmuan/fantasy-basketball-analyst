import type { AnalyzeInput } from "./analyze";
import { categoryValue, isLowerCategory, parseCategories, STANDARD_NINE, isStandardNine, zeroBase, type BaseKey } from "./anycat";
import { addDays } from "./availability";
import { asFraction } from "./banked";
import { mondayOf } from "./matchup";
import { checkPeriods, periodAt, type Period } from "./period";
import type { Snapshot } from "./snapshot";

/**
 * Issue #74: `as_of` after the matchup period's last day. With `so_far` the period is over and its live score is the final:
 * the result is that final (categories won, lost and tied), with no streaming plan and nothing left to simulate. Without
 * `so_far` the next period is shown instead, said in one card line. Never an error.
 */
export interface FinalResult {
  /** "6-3", or "5-3-1" with a tie; points leagues: "112.5-98.0". */
  score: string;
  result: "won" | "lost" | "tied";
  /** Category leagues: each category's final values and who took it. */
  categories?: { name: string; you: number; opponent: number; result: "won" | "lost" | "tied" }[];
  /** Points leagues: the final points. */
  points?: { you: number; opponent: number };
}
export interface PeriodOver {
  /** The period that ended. */
  ended: { start: string; end: string; label?: string };
  /** Without `so_far`: the period shown instead. */
  showing?: { start: string; end: string; label?: string };
  final?: FinalResult;
  /** The card line, e.g. "Week 7 is over; showing Week 8." */
  note: string;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nextLabel = (label: string | undefined, steps: number) => {
  const m = label?.match(/^(.*?)(\d+)(\D*)$/);
  return m ? `${m[1]}${Number(m[2]) + steps}${m[3]}` : undefined;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const span = (p: { start: string; end: string; label?: string }) => p.label ?? `${shortDay(p.start)} - ${shortDay(p.end)}`;

/** One side's banked stats as base totals, for the final category values. */
function baseOfSide(x: Record<string, number | undefined>, nineKeys: boolean): Record<BaseKey, number> {
  const b = zeroBase();
  for (const k of Object.keys(b) as BaseKey[]) if (isNum(x[k])) b[k] = x[k]!;
  if (nineKeys && isNum(x.tov)) b.turnovers = x.tov;
  if (isNum(x.reb) && !isNum(x.oreb) && !isNum(x.dreb)) { b.dreb = x.reb; b.oreb = 0; }
  return b;
}

/** The final of a period that is over, from the live score given. */
export function finalOf(input: AnalyzeInput): FinalResult {
  const sf = input.matchup!.so_far as unknown as { you: Record<string, number | undefined>; opponent: Record<string, number | undefined> };
  const cmp = (a: number, b: number, lower = false): "won" | "lost" | "tied" => (Math.abs(a - b) < 1e-9 ? "tied" : (a > b) !== lower ? "won" : "lost");
  if (input.league.scoring) {
    const y = sf.you.points ?? 0, o = sf.opponent.points ?? 0;
    return { score: `${y.toFixed(1)}-${o.toFixed(1)}`, result: cmp(y, o), points: { you: y, opponent: o } };
  }
  const codes = input.league.categories ? parseCategories(input.league.categories) : [...STANDARD_NINE];
  const nine = isStandardNine(codes) || !input.league.categories;
  const value = (x: Record<string, number | undefined>, code: string): number => {
    const pct = code === "FG%" ? x.fg_pct : code === "FT%" ? x.ft_pct : undefined;
    const made = code === "FG%" ? [x.fgm, x.fga] : code === "FT%" ? [x.ftm, x.fta] : undefined;
    if (made && !(isNum(made[0]) && isNum(made[1])) && isNum(pct)) return asFraction(pct);
    if (code === "PTS" && isNum(x.pts)) return x.pts;
    return categoryValue(code, baseOfSide(x, nine));
  };
  const categories = codes.map((c) => {
    const you = value(sf.you, c), opponent = value(sf.opponent, c);
    return { name: c, you: Math.round(you * 1000) / 1000, opponent: Math.round(opponent * 1000) / 1000, result: cmp(you, opponent, isLowerCategory(c)) };
  });
  const w = categories.filter((c) => c.result === "won").length, l = categories.filter((c) => c.result === "lost").length, t = categories.length - w - l;
  return { score: `${w}-${l}${t ? `-${t}` : ""}`, result: w > l ? "won" : w < l ? "lost" : "tied", categories };
}

/**
 * When `as_of` (or `matchup.daily.from`) is after the matchup period, the request to run instead and what to say. Unchanged
 * otherwise. With `so_far`: the same period with nothing left to play (games_left all 0, no daily section). Without: the next
 * period that holds `as_of`, against typical opponents (the opponent read was the ended period's).
 */
export function periodOver(input: AnalyzeInput, snapshot: Snapshot): { input: AnalyzeInput; over?: PeriodOver } {
  const m = input.matchup;
  if (!m || input.league.format === "roto") return { input };
  const asOf = input.as_of ?? snapshot.generated_at.slice(0, 10);
  const day = m.daily?.from && m.daily.from > asOf ? m.daily.from : asOf;
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const first = periodAt(m.week_start ?? mondayOf(snapshot.generated_at), periods, m.period_end);
  if (day <= first.end) return { input };
  const ended = { start: first.start, end: first.end, ...(m.week_label ? { label: m.week_label } : {}) };
  if (m.so_far) {
    const final = finalOf(input);
    const { daily: _d, ...rest } = m;
    const so_far = { ...m.so_far, games_left: {} as Record<string, number> };
    delete (so_far as { remaining_share?: number }).remaining_share;
    const word = final.result === "tied" ? "tied" : final.result;
    return {
      input: { ...input, matchup: { ...rest, so_far } },
      over: { ended, final, note: `${span(ended)} is over: you ${word}, ${final.score}.` },
    };
  }
  // The next period that holds the day: the league's list, else the same length as the one that ended.
  let p: Period = first, steps = 0;
  while (day > p.end && steps < 60) {
    const start = addDays(p.end, 1);
    p = periods.length || !m.period_end ? periodAt(start, periods) : periodAt(start, periods, addDays(start, first.days - 1));
    steps++;
  }
  const label = nextLabel(m.week_label, steps);
  const showing = { start: p.start, end: p.end, ...(label ? { label } : {}) };
  const { opponent: _o, opponent_name: _n, so_far: _s, ...rest } = m;
  const daily = m.daily ? { ...m.daily, ...(m.daily.from && m.daily.from <= first.end ? { from: undefined } : {}) } : undefined;
  if (daily && daily.from === undefined) delete daily.from;
  const next = {
    ...rest, week_start: p.start, ...(label ? { week_label: label } : { week_label: undefined }),
    ...(m.period_end && !periods.length ? { period_end: p.end } : {}), ...(daily ? { daily } : {}),
  };
  if (next.week_label === undefined) delete next.week_label;
  return { input: { ...input, matchup: next }, over: { ended, showing, note: `${span(ended)} is over; showing ${span(showing)}.` } };
}
