import { addDays, diffDays } from "./availability";
import type { SnapshotWeek, Snapshot } from "./snapshot";

/**
 * Matchup periods (issue #43). Hosts merge two NBA weeks into one matchup when the NBA schedule is thin: the NBA Cup knockout
 * week and the All-Star break week. The whole period is the matchup: its games, its days, its share left and its luck.
 * A league with no period given plays Monday-to-Sunday weeks, exactly as before.
 */
export interface MatchupPeriod {
  /** First day (a Monday, YYYY-MM-DD). */
  start: string;
  /** Last day (a Sunday, YYYY-MM-DD). */
  end: string;
}

/** A period as the engine uses it: its days, and its length in weeks (1 for an ordinary week, 2 for a two-week period). */
export interface Period extends MatchupPeriod { days: number; weeks: number }

const ordinary = (start: string): Period => ({ start, end: addDays(start, 6), days: 7, weeks: 1 });

/** Check a list of periods from the request or the league card. */
export function checkPeriods(list: unknown, label: string): MatchupPeriod[] {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new Error(`${label} must be a list of {start, end} dates`);
  return list.map((p, i) => {
    const s = (p as MatchupPeriod)?.start, e = (p as MatchupPeriod)?.end;
    if (typeof s !== "string" || typeof e !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e))
      throw new Error(`${label}[${i}] needs start and end as YYYY-MM-DD`);
    const d = diffDays(s, e) + 1;
    if (d < 1 || d > 28) throw new Error(`${label}[${i}]: end must be on or after start and the period at most 28 days`);
    return { start: s, end: e };
  });
}

/** Turn a start and end into a Period. */
export function periodFrom(start: string, end: string): Period {
  const days = diffDays(start, end) + 1;
  return { start, end, days, weeks: days / 7 };
}

/**
 * The matchup period that starts on `weekStart` (or contains it): an explicit `periodEnd` first, then the league's list of
 * periods, else an ordinary Monday-to-Sunday week.
 */
export function periodAt(weekStart: string, periods: MatchupPeriod[], periodEnd?: string): Period {
  if (periodEnd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) throw new Error("matchup.period_end must be YYYY-MM-DD");
    const p = periodFrom(weekStart, periodEnd);
    if (p.days < 1 || p.days > 28) throw new Error(`matchup.period_end (${periodEnd}) must be on or after week_start (${weekStart}) and at most 28 days after it`);
    return p;
  }
  const hit = periods.find((p) => weekStart >= p.start && weekStart <= p.end);
  return hit ? periodFrom(hit.start, hit.end) : ordinary(weekStart);
}

/** A scheduled matchup period: games per team over the whole period, TBD slots in it, and its length. */
export interface PeriodWeek extends SnapshotWeek { end: string; weeks: number }

/**
 * Schedule weeks merged into matchup periods: a two-week period is one entry with both weeks' games and TBD slots.
 * With no periods every week stays as it is (weeks = 1).
 */
export function mergeIntoPeriods(weeks: SnapshotWeek[], periods: MatchupPeriod[]): PeriodWeek[] {
  const out: PeriodWeek[] = [];
  for (const w of weeks) {
    const p = periodAt(w.start, periods);
    const last = out[out.length - 1];
    if (last && p.start === last.start && p.days > 7) {
      for (const [t, n] of Object.entries(w.games)) last.games[t] = (last.games[t] ?? 0) + n;
      if (w.tbd_slots) last.tbd_slots = (last.tbd_slots ?? 0) + w.tbd_slots;
      continue;
    }
    if (p.days > 7 && w.start !== p.start) {
      // A list that starts in the middle of a period: the entry still covers only what is listed, from this week on.
      out.push({ ...w, games: { ...w.games }, end: p.end, weeks: periodFrom(w.start, p.end).weeks });
      continue;
    }
    out.push({ ...w, games: { ...w.games }, end: p.days > 7 ? p.end : addDays(w.start, 6), weeks: p.days > 7 ? p.weeks : 1 });
  }
  return out;
}

/** Games per team in a period, from the day-by-day schedule, else from the weekly table. Null when neither covers it. */
export function periodGames(snapshot: Snapshot, weeks: SnapshotWeek[], p: Period): { games: Record<string, number>; tbd: number; tbdDays: string[] } | null {
  const days = snapshot.schedule?.days;
  if (days && Object.keys(days).some((d) => d >= p.start && d <= p.end)) {
    const games: Record<string, number> = {};
    let tbd = 0;
    const tbdDays: string[] = [];
    for (let d = p.start; d <= p.end; d = addDays(d, 1)) {
      for (const t of days[d] ?? []) games[t] = (games[t] ?? 0) + 1;
      const n = snapshot.schedule?.tbd_days?.[d] ?? 0;
      if (n) { tbd += n; tbdDays.push(d); }
    }
    // The weekly table may know of TBD slots the day list does not carry.
    if (tbd === 0) for (const w of weeks) if (w.start > addDays(p.start, -7) && w.start <= p.end) tbd += w.tbd_slots ?? 0;
    return { games, tbd, tbdDays };
  }
  const inP = weeks.filter((w) => w.start >= p.start && w.start <= p.end);
  if (inP.length === 0) return null;
  const games: Record<string, number> = {};
  let tbd = 0;
  for (const w of inP) { for (const [t, n] of Object.entries(w.games)) games[t] = (games[t] ?? 0) + n; tbd += w.tbd_slots ?? 0; }
  return { games, tbd, tbdDays: [] };
}

/**
 * Luck over a longer period, measured (issue #43): on 2025-26 game logs (1,500 random 13-player rosters, the same method as
 * the weekly luck), the luck of a two-week period was 0.69 to 0.74 of one week's in relative terms across categories and
 * FG% / FT% (12 two-week periods against 25 weeks). That is 1 / sqrt(2) = 0.71, so luck is scaled by 1 / sqrt(weeks).
 */
export const periodLuck = (weeks: number): number => (weeks === 1 ? 1 : 1 / Math.sqrt(weeks));

export const PERIOD_LUCK_NOTE = (p: Period) =>
  `This matchup period runs ${p.days} days (${p.start} to ${p.end}), not one week: games, the share left and luck all cover the whole period. ` +
  `Luck over the period is the one-week luck times ${periodLuck(p.weeks).toFixed(2)} (1 / sqrt(${+p.weeks.toFixed(2)} weeks)): measured on 2025-26 game logs, where two-week luck was 0.69 to 0.74 of one week's across categories.`;

/** The TBD note, said first (issue #43): how many TBD slots fall in the period and how they are counted. */
export const PERIOD_TBD_NOTE = (n: number, p: Period, tbdDays: string[]) =>
  `WARNING: ${n} game slot(s) in this matchup period (${p.start} to ${p.end}${tbdDays.length ? `; on ${tbdDays.join(", ")}` : ""}) are still "TBD" in the NBA schedule (NBA Cup knockout games whose teams are not known yet). ` +
  `They are counted for nobody: no player gets a game for them, so the teams that end up playing them have game counts that are too low by one each. Treat these numbers as rougher, and run again once the teams are known.`;
