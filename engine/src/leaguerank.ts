import type { Snapshot } from "./snapshot";
import { resolvePlayer } from "./snapshot";
import { estimateForm, seasonGamesOf, splitsFor } from "./recent";
import { seasonLabel, startYear } from "./history";
import { addDays } from "./availability";
import { mondayOf, draftLeagues, dayPicker, type OpponentDays } from "./matchup";
import {
  anyTotals, anyValue, baseOf, buildAnyBaseline, categoryValue, isLowerCategory, neededStats, scaledAny, simulateAny, zeroBase,
  type AnyTotals, type PlayerBase,
} from "./anycat";
import type { EachCategory } from "./matchup";

/**
 * Issue #99: where a team stands among its real leaguemates, the whole active roster counted.
 *
 * Every team (yours and each leaguemate's, read from the league) is played the same way over the next `weeks` weeks of the real
 * NBA schedule: in a daily-lock league each day the best `slots` players among those whose team plays that day (bench players
 * start on idle days: matchup.ts `dayPicker`, the same code the typical opponents use); in a weekly-lock league the best
 * `slots` players' games all week. Totals are per week (the horizon divided by its weeks). Then, per category, your rank among
 * the teams and your value against the league average; and the headline: expected categories won a week (each-category
 * leagues) or the week win chance (one-win leagues) against a leaguemate drawn at random, simulated with the usual weekly luck,
 * with every team's same number so you get a rank by it too.
 *
 * Without the leaguemates' rosters, the fallback is the same counting against typical teams from simulated drafts of a league
 * this size (full rosters, fielded the same way), with percentiles instead of ranks; the output says which.
 */
export interface LeagueRankCategory {
  category: string;
  /** Leaguemates: 1 = best among `teams`. */
  rank?: number;
  /** Simulated fallback: share of typical teams you beat in this category's weekly value (0-100). */
  percentile?: number;
  /** Your value a week (a percentage as 0-1) and the league average (leaguemates, or the typical teams). */
  you: number;
  league_avg: number;
}
export interface LeagueRank {
  /** "leaguemates": the real rosters were read; "simulated": typical teams from simulated drafts (no rosters given). */
  source: "leaguemates" | "simulated";
  /** Teams ranked (yours included), or typical teams compared with. */
  teams: number;
  /** How lineups were counted: day by day (whole roster) or the best `slots` players all week. */
  lineup: "daily" | "weekly";
  slots: number;
  /** First day and number of weeks counted. */
  from: string;
  weeks: number;
  categories: LeagueRankCategory[];
  /** Against a leaguemate (or typical team) drawn at random: expected categories won a week (each-category) or the week win chance in percent. */
  headline: {
    expected_categories?: number; of?: number; week_win_pct?: number; rank?: number;
    /**
     * Issue #98 with #99: your stated punt. The same against a leaguemate drawn at random, counted over the kept categories only
     * (each-category: expected kept categories won, of the kept count; one-win: the week win chance with the punted ones counted
     * as lost), and your rank among the teams by it (every team scored over the same kept categories).
     */
    punt?: { punted: string[]; expected_categories?: number; of: number; week_win_pct?: number; rank?: number };
  };
  /** Leaguemates: every team's headline number, best first (`you` marks yours); `punt_value` the same over your kept categories. */
  table?: { team: string; value: number; punt_value?: number; you?: true }[];
  /** Players not found in the data, per team: left out of that team. */
  left_out?: { team: string; players: string[] }[];
  /** One sentence to say before the first rank or percentile. */
  say: string;
}

export interface LeagueRosterInput { team: string; roster: { name: string; status?: string }[] }

interface P { base: PlayerBase; team?: string; value: number }

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Each team's day-by-day schedule over [from, from + 7·weeks). */
function scheduleDays(snapshot: Snapshot, from: string, weeks: number): OpponentDays | undefined {
  const sched = snapshot.schedule?.days;
  if (!sched) return undefined;
  const days = Array.from({ length: 7 * weeks }, (_, i) => addDays(from, i)).filter((d) => sched[d] !== undefined);
  if (days.length === 0) return undefined;
  const cache = new Map<string, Map<string, number>>();
  return {
    days,
    on: (team) => {
      const k = team ?? "";
      let m = cache.get(k);
      if (!m) cache.set(k, (m = new Map(days.filter((d) => team && sched[d]!.includes(team)).map((d) => [d, 1] as const))));
      return m;
    },
  };
}

export function leagueRank(
  input: {
    league: { teams: number; roster_spots: number; lineup_lock?: string };
    roster: { name: string; status?: string }[];
    league_rosters?: LeagueRosterInput[];
    team_name?: string; as_of?: string; reference?: string; seed?: number;
  },
  snapshot: Snapshot, codes: string[], slots: number, each: EachCategory | undefined,
  opts: { weeks?: number; sims?: number; punt?: string[] } = {},
): LeagueRank | undefined {
  const weeks = opts.weeks ?? 4;
  const from = mondayOf(input.as_of ?? snapshot.generated_at.slice(0, 10));
  const sched = scheduleDays(snapshot, from, weeks);
  if (!sched) return undefined;
  const weeksCounted = Math.round((sched.days.length / 7) * 10) / 10;
  const daily = input.league.lineup_lock === "daily";
  const reference = input.reference ?? snapshot.reference_season;
  const current = seasonLabel(startYear(reference) + 1);
  const recent = splitsFor(snapshot.recent, current);
  const seasonGames = seasonGamesOf(snapshot.players, current);
  const needed = neededStats(codes);

  // Everyone in the data valued on rest-of-season form; the ranking value from this league's categories.
  const est = new Map<number, { base: PlayerBase; gp: number; mpg: number; team?: string }>();
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current, horizon: "rest_of_season", recent, seasonGames });
    if (!e.averages) continue;
    let base: PlayerBase;
    try { base = baseOf({ ...e.averages, min: e.averages.min ?? 0 }, needed); } catch { continue; }
    est.set(p.id, { base, gp: e.effectiveGames, mpg: e.averages.min ?? 0, team: p.team });
  }
  const { teams, roster_spots } = input.league;
  const baseline = buildAnyBaseline([...est.values()], codes, teams * roster_spots);
  const playerOf = (id: number): P | undefined => { const x = est.get(id); return x ? { base: x.base, team: x.team, value: anyValue(x.base, codes, baseline) } : undefined; };

  const leftOut: NonNullable<LeagueRank["left_out"]> = [];
  const rosterOf = (team: string, list: { name: string; status?: string }[]): P[] => {
    const out: P[] = [], miss: string[] = [];
    for (const r of list) {
      if (r.status === "IL") continue;
      const m = resolvePlayer(r.name, snapshot.players);
      const p = m.status === "matched" ? playerOf(m.player.id) : undefined;
      if (p) out.push(p); else miss.push(r.name);
    }
    if (miss.length) leftOut.push({ team, players: miss });
    return out;
  };

  const pick = daily ? dayPicker<P>(sched, slots) : undefined;
  const totalsOf = (r: P[]): AnyTotals => {
    let t: AnyTotals;
    if (pick) {
      const sum = zeroBase(), ddGames: number[] = [], tdGames: number[] = [];
      pick(r, (list) => { for (const { p, g } of list) { for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += p.base[k] * g; if (p.base.dd > 0) ddGames.push(p.base.dd * g); if (p.base.td > 0) tdGames.push(p.base.td * g); } });
      t = { t: sum, ddGames, tdGames };
    } else {
      t = anyTotals(r.map((p) => ({ base: p.base, games: sched.on(p.team).size, value: p.value })), slots);
    }
    return scaledAny(t, 7 / sched.days.length);
  };

  const youName = input.team_name ?? "Your team";
  const mine = totalsOf(rosterOf(youName, input.roster));
  const others = input.league_rosters?.filter((t) => t.roster.length > 0);
  const real = Boolean(others && others.length >= 2);
  const field: { team: string; t: AnyTotals }[] = real
    ? others!.map((x) => ({ team: x.team, t: totalsOf(rosterOf(x.team, x.roster)) }))
    : draftLeagues([...est.keys()].map((id) => playerOf(id)!).filter(Boolean), { teams, rosterSpots: roster_spots }, { leagues: 40, seed: input.seed ?? 1 }, "leagueRank").flat().map((r, i) => ({ team: `typical ${i + 1}`, t: totalsOf(r) }));

  const value = (c: string, t: AnyTotals) => categoryValue(c, t.t);
  const better = (c: string, a: number, b: number) => (isLowerCategory(c) ? a < b : a > b);
  const categories: LeagueRankCategory[] = codes.map((c) => {
    const you = value(c, mine), vals = field.map((x) => value(c, x.t));
    const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
    const row: LeagueRankCategory = { category: c, you: r3(you), league_avg: r3(avg) };
    if (real) row.rank = 1 + vals.filter((v) => better(c, v, you)).length;
    else row.percentile = Math.round((100 * vals.filter((v) => better(c, you, v)).length + 50 * vals.filter((v) => v === you).length) / vals.length);
    return row;
  });

  const sims = opts.sims ?? 2000;
  const punt = opts.punt?.length ? opts.punt : undefined;
  const kept = codes.filter((c) => !punt?.includes(c));
  const round = (x: number) => (each ? r2(x) : Math.round(x));
  const score = (me: AnyTotals, opp: AnyTotals[]) => {
    const r = simulateAny(me, opp, codes, { weeks: sims, seed: input.seed ?? 1, slots, ...(each ? { eachCategory: each } : {}), ...(punt ? { punt } : {}) });
    const all = each ? r.each!.score : r.weekWin * 100;
    // Issue #98: over the kept categories, from the same simulated weeks.
    const keptScore = !punt ? undefined : each ? kept.reduce((t, c) => t + (r.categories[c] ?? 0) + each.tieValue * (r.categoryTies[c] ?? 0), 0) : (r.puntWeekWin ?? 0) * 100;
    return { all, kept: keptScore };
  };
  const you = score(mine, field.map((x) => x.t));
  const headline: LeagueRank["headline"] = each ? { expected_categories: r2(you.all), of: codes.length } : { week_win_pct: Math.round(you.all) };
  if (punt) headline.punt = { punted: punt, of: kept.length, ...(each ? { expected_categories: r2(you.kept!) } : { week_win_pct: Math.round(you.kept!) }) };
  let table: LeagueRank["table"];
  if (real) {
    const all = [{ team: youName, t: mine, you: true as const }, ...field];
    table = all.map((x, i) => {
      const s = i === 0 ? you : score(x.t, all.filter((_, j) => j !== i).map((y) => y.t));
      return { team: x.team, value: round(s.all), ...(s.kept !== undefined ? { punt_value: round(s.kept) } : {}), ...("you" in x ? { you: true as const } : {}) };
    }).sort((a, b) => b.value - a.value);
    headline.rank = 1 + table.filter((x) => !x.you && x.value > round(you.all)).length;
    if (headline.punt) headline.punt.rank = 1 + table.filter((x) => !x.you && x.punt_value! > round(you.kept!)).length;
  }
  const lineupText = daily ? `the whole active roster with daily lineups (the best ${slots} with a game each day)` : `the best ${slots} players' games each week`;
  const say = real
    ? `Ranked among the ${field.length + 1} teams in your league, every roster counted the same way: ${lineupText}, over the next ${weeksCounted} weeks of the real schedule.`
    : `Compared with typical teams from simulated ${teams}-team drafts (your leaguemates' rosters were not read), every team counted the same way: ${lineupText}, over the next ${weeksCounted} weeks of the real schedule.`;
  return {
    source: real ? "leaguemates" : "simulated", teams: real ? field.length + 1 : field.length, lineup: daily ? "daily" : "weekly", slots, from, weeks: weeksCounted,
    categories, headline, ...(table ? { table } : {}), ...(leftOut.length ? { left_out: leftOut } : {}), say,
  };
}
