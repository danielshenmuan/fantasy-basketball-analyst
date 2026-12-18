import type { Snapshot } from "./snapshot";
import { resolvePlayer } from "./snapshot";
import { estimateForm, rookieRuleFor, seasonGamesOf, splitsFor } from "./recent";
import { seasonLabel, startYear } from "./history";
import { addDays, availabilityFromHost, DEFAULT_RAMP, gameWeights, nextMonday, outForSeason, shortDate, type Availability } from "./availability";
import { mondayOf, draftLeagues, type OpponentDays } from "./matchup";
import {
  anyTotals, anyValue, baseOf, plusAny, buildAnyBaseline, categoryValue, isLowerCategory, neededStats, scaledAny, simulateAny, zeroBase,
  type AnyTotals, type PlayerBase,
} from "./anycat";
import type { EachCategory } from "./matchup";

/**
 * Issue #99: where a team stands among its real leaguemates, the whole active roster counted.
 *
 * Every team (yours and each leaguemate's, read from the league) is played the same way over the next `weeks` weeks of the real
 * NBA schedule: in a daily-lock league each day the best `slots` players among those whose team plays that day (bench players
 * start on idle days: matchup.ts `dayPicker`, the same code the typical opponents use); in a weekly-lock league every active
 * player's games all week, bench included (issue #209: no best-`slots` cut). Totals are per week (the horizon divided by its weeks). Then, per category, your rank among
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
  /** How lineups were counted: day by day (whole roster, `slots` starters a day) or every active player all week. */
  lineup: "daily" | "weekly";
  slots: number;
  /** First day and number of weeks counted (calendar weeks; a shorter schedule gives a fraction). */
  from: string;
  weeks: number;
  /** Issue #208: `you` and `league_avg` are an average week (the span's totals divided by its weeks). */
  unit: "per_week";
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
  /**
   * Issue #117: your injured players counted from the day they are back (a return date given, or with none the default the
   * outlook uses: back next week), with the ramp-up; leaguemates' the same way. Out for the season: never counted.
   */
  back_from_il?: { name: string; date: string; source: "given" | "assumed" }[];
  out_for_season?: string[];
  /** Leaguemates' injured players with no return date, assumed back next week like yours. */
  leaguemates_assumed_back?: number;
  /** One line for the card: who on your injured list is counted from when. */
  il_note?: string;
  /** One sentence to say before the first rank or percentile. */
  say: string;
}

/** A rostered player as read from the league: the host's injury tag and return date when it shows them (issue #117). */
/** `positions` and `slot` are the host's (issue #158): kept so a team read from this list can be used as a matchup opponent without losing them. */
export interface LeagueRosterPlayer { name: string; status?: string; injury?: string; return_date?: string; positions?: string | string[]; slot?: string }
export interface LeagueRosterInput { team: string; team_key?: string; roster: LeagueRosterPlayer[] }

interface P {
  base: PlayerBase; team?: string; value: number;
  /** Issue #117: out until a return day; `w` the weight of each of his team's games (0 out, the ramp share early in a return). */
  out?: { av: Availability; w: Map<string, number>; il: boolean };
}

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
    league: { teams: number; roster_spots: number; lineup_lock?: string; season_start?: string };
    roster: LeagueRosterPlayer[];
    league_rosters?: LeagueRosterInput[];
    team_name?: string; as_of?: string; reference?: string; seed?: number;
    ramp?: { games: number; share: number } | false;
  },
  snapshot: Snapshot, codes: string[], slots: number, each: EachCategory | undefined,
  opts: { weeks?: number; sims?: number; punt?: string[] } = {},
): LeagueRank | undefined {
  const weeks = opts.weeks ?? 4;
  const from = mondayOf(input.as_of ?? snapshot.generated_at.slice(0, 10));
  const sched = scheduleDays(snapshot, from, weeks);
  if (!sched) return undefined;
  // Issue #208: every number is an average week. The calendar span from the first day to the last scheduled day is the divisor
  // (a day with no NBA games still belongs to its week), so 4 weeks with an empty Christmas Eve are 4 weeks, not 3.9.
  const lastSched = sched.days[sched.days.length - 1]!;
  const spanDays = Math.round((Date.parse(lastSched) - Date.parse(from)) / 86400000) + 1;
  const weeksCounted = Math.round((spanDays / 7) * 10) / 10;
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
  // Issue #212: a rostered rookie (no completed season, on any team) counts as last season's average player for 2 fantasy weeks,
  // then his own games fade in. Only rostered players: the pool and the yardstick above are left as they were.
  const rookieRule = rookieRuleFor(snapshot.players, reference, input.as_of ?? snapshot.generated_at.slice(0, 10), input.league.season_start);
  const rosteredOf = (pl: Snapshot["players"][number]): P | undefined => {
    if (!rookieRule || pl.seasons.some((s) => s.season !== current && s.gp > 0)) return playerOf(pl.id);
    const e = estimateForm(pl, { reference, current, horizon: "rest_of_season", recent, seasonGames, rookie: rookieRule });
    if (!e.averages) return undefined;
    try { const base = baseOf({ ...e.averages, min: e.averages.min ?? 0 }, needed); return { base, team: pl.team, value: anyValue(base, codes, baseline) }; } catch { return undefined; }
  };

  // Issue #117: injured players count from the day they are back, as in the outlook and trades (#52, #61): a return date given
  // is used with the ramp-up; with none, an IL or OUT player is back next week (from today); out for the season never counts.
  const asOf = input.as_of ?? snapshot.generated_at.slice(0, 10);
  const backNext = nextMonday(asOf);
  const ramp = input.ramp === false ? null : (input.ramp ?? DEFAULT_RAMP);
  const lastDay = addDays(from, 7 * weeks - 1);
  const il: { mine: boolean; name: string; date?: string; source?: "given" | "assumed"; season?: true }[] = [];
  const availabilityOf = (r: LeagueRosterPlayer): Availability | null | undefined => {
    const onIL = r.status === "IL";
    if (outForSeason(r.injury) && !r.return_date) return null;
    // On the injured list he is out until his return day, whatever the day-to-day tag says.
    const tag = onIL ? "OUT" : r.injury;
    const h = availabilityFromHost(tag, r.return_date, asOf, ramp);
    if (!h.av) return undefined;
    return onIL ? { ...h.av, outFrom: from < h.av.outFrom ? from : h.av.outFrom } : h.av;
  };

  const leftOut: NonNullable<LeagueRank["left_out"]> = [];
  const rosterOf = (team: string, list: LeagueRosterPlayer[], mine = false): P[] => {
    const out: P[] = [], miss: string[] = [];
    for (const r of list) {
      const av = availabilityOf(r);
      const m = resolvePlayer(r.name, snapshot.players);
      const name = m.status === "matched" ? m.player.name : r.name;
      if (av === null) { if (r.status === "IL") il.push({ mine, name, season: true }); continue; }
      const p = m.status === "matched" ? rosteredOf(m.player) : undefined;
      if (!p) { miss.push(r.name); continue; }
      if (av) {
        const w = new Map(gameWeights(snapshot, p.team, from, sched.on(p.team).size, av, lastDay).games.map((g) => [g.date, g.w] as const));
        out.push({ ...p, out: { av, w, il: r.status === "IL" } });
        if (r.status === "IL" || av.assumedReturn) il.push({ mine, name, date: av.returnDate ?? undefined, source: r.return_date ? "given" : "assumed" });
      } else out.push(p);
    }
    if (miss.length) leftOut.push({ team, players: miss });
    return out;
  };

  const present = (p: P, day: string) => !p.out || day < p.out.av.outFrom || (p.out.av.returnDate !== null && day >= p.out.av.returnDate);
  const weightOn = (p: P, day: string) => (p.out ? (p.out.w.get(day) ?? 0) : 1);
  const totalsOf = (r: P[]): AnyTotals => {
    // A player back from injury takes an active roster spot; past the roster's size the lowest-valued active player sits out.
    const cap = Math.max(roster_spots, r.filter((p) => !p.out?.il).length);
    const sorted = [...r].sort((a, b) => b.value - a.value);
    let t: AnyTotals;
    if (daily) {
      // Each day the best `slots` among the players on the roster whose team plays that day (bench players start on idle days).
      const sum = zeroBase(), ddGames: number[] = [], tdGames: number[] = [];
      const ons = sorted.map((p) => sched.on(p.team));
      for (const day of sched.days) {
        let onRoster = 0, started = 0;
        for (let j = 0; j < sorted.length && started < slots; j++) {
          const p = sorted[j]!;
          if (!present(p, day)) continue;
          if (++onRoster > cap) break;
          const g = (ons[j]!.get(day) ?? 0) * weightOn(p, day);
          if (!(g > 0)) continue;
          started++;
          for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += p.base[k] * g;
          if (p.base.dd > 0) ddGames.push(p.base.dd * g);
          if (p.base.td > 0) tdGames.push(p.base.td * g);
        }
      }
      t = { t: sum, ddGames, tdGames };
    } else if (!r.some((p) => p.out)) {
      // Issue #209: every active player's games count, bench included (no best-`slots` cut).
      t = anyTotals(r.map((p) => ({ base: p.base, games: sched.on(p.team).size, value: p.value })), cap);
    } else {
      // Weekly lock: week by week, every player on the roster that week (back by its last day), bench included (issue #209).
      let acc: AnyTotals | undefined;
      for (let k = 0; k < weeks; k++) {
        const wDays = sched.days.filter((d) => d >= addDays(from, 7 * k) && d <= addDays(from, 7 * k + 6));
        if (!wDays.length) continue;
        const end = addDays(from, 7 * k + 6);
        const on = sorted.filter((p) => !p.out || present(p, end)).slice(0, cap);
        const week = anyTotals(on.map((p) => ({ base: p.base, value: p.value, games: wDays.reduce((s, d) => s + (sched.on(p.team).get(d) ?? 0) * weightOn(p, d), 0) })), cap);
        acc = acc ? plusAny(acc, week) : week;
      }
      t = acc ?? { t: zeroBase(), ddGames: [], tdGames: [] };
    }
    return scaledAny(t, 7 / spanDays);
  };

  const youName = input.team_name ?? "Your team";
  const mine = totalsOf(rosterOf(youName, input.roster, true));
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
  const weeksText = Number.isInteger(weeksCounted) ? `${weeksCounted} week${weeksCounted === 1 ? "" : "s"}` : `${spanDays} days`;
  const lineupText = daily ? `the whole active roster with daily lineups (the best ${slots} with a game each day)` : `every active player's games each week, bench included`;
  const say = real
    ? `Ranked among the ${field.length + 1} teams in your league, every roster counted the same way: ${lineupText}, over the next ${weeksText} of the real schedule. Every number is per week: the average week over that span.`
    : `Compared with typical teams from simulated ${teams}-team drafts (your leaguemates' rosters were not read), every team counted the same way: ${lineupText}, over the next ${weeksText} of the real schedule. Every number is per week: the average week over that span.`;
  // Issue #117: one line naming your injured players and the day each is counted from.
  const backIL = il.filter((x) => x.mine && !x.season).map((x) => ({ name: x.name, date: x.date!, source: x.source! }));
  const seasonOut = il.filter((x) => x.mine && x.season).map((x) => x.name);
  const mateAssumed = real ? il.filter((x) => !x.mine && !x.season && x.source === "assumed").length : 0;
  const list = (src: "given" | "assumed") => backIL.filter((x) => x.source === src).map((x) => `${x.name} ${shortDate(x.date)}`).join(", ");
  const ilNote = backIL.length || seasonOut.length || mateAssumed
    ? [
      ...(backIL.length ? [`League rank counts injured players from the day they are back: ${[list("given") && `${list("given")} (return dates given)`, list("assumed") && `${list("assumed")} (no return date: assumed back next week, ${shortDate(backNext)})`].filter(Boolean).join("; ")}.`] : []),
      ...(seasonOut.length ? [`Out for the season, not counted: ${seasonOut.join(", ")}.`] : []),
      ...(mateAssumed ? [`${mateAssumed} injured leaguemate player${mateAssumed === 1 ? "" : "s"} with no return date ${mateAssumed === 1 ? "is" : "are"} assumed back next week too.`] : []),
    ].join(" ")
    : undefined;
  return {
    source: real ? "leaguemates" : "simulated", teams: real ? field.length + 1 : field.length, lineup: daily ? "daily" : "weekly", slots, from, weeks: weeksCounted, unit: "per_week",
    categories, headline, ...(table ? { table } : {}), ...(leftOut.length ? { left_out: leftOut } : {}),
    ...(backIL.length ? { back_from_il: backIL } : {}), ...(seasonOut.length ? { out_for_season: seasonOut } : {}),
    ...(mateAssumed ? { leaguemates_assumed_back: mateAssumed } : {}), ...(ilNote ? { il_note: ilNote } : {}), say,
  };
}
