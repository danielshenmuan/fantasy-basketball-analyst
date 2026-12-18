import { fantasyValueOf } from "./scoring";
import { categoryZ } from "./fantasyValue";
import { estimateAverages, GAMES_CAP, RECENCY_WEIGHTS } from "./history";
import { RATE_CATEGORIES, type Benchmark } from "./simulate";
import {
  CATEGORIES, type Band, type Category, type Confidence, type LeagueBaselines, type PlayerHistory,
} from "./types";
import { ENGINE_VERSION } from "./fantasyValue";
import { lowConfidenceNote, missedSeasonNote, type FormEstimate, type PlayerBasis } from "./recent";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-02" -> "Nov 2". */
const dayLabel = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

/** A note as a sentence: first letter capitalised, full stop. */
const sentence = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}.`;

/** One sentence for a minutes change (issue #45). */
export function roleNote(rc: import("./recent").RoleChange): string {
  const where = rc.window === "season" ? "this season" : `the ${rc.window === "last7" ? "last 7" : rc.window === "last15" ? "last 15" : "last 30"} days`;
  return `Role ${rc.to_mpg < rc.from_mpg ? "shrank" : "grew"}: ${rc.to_mpg} minutes a game in ${where}, against ${rc.from_mpg} ${rc.vs === "season" ? "for the season" : rc.vs === "earlier" ? "earlier this season" : "last season"}; valued on the new minutes.`;
}

/** Percentile cutoffs for the bands (a design default). */
export interface Cutoffs { elite: number; strong: number; neutral: number }
export const DEFAULT_CUTOFFS: Cutoffs = { elite: 85, strong: 60, neutral: 40 };

export function bandFor(percentile: number, cut: Cutoffs = DEFAULT_CUTOFFS): Band {
  if (percentile >= cut.elite) return "elite";
  if (percentile >= cut.strong) return "strong";
  if (percentile >= cut.neutral) return "neutral";
  return "weak";
}

/** Share of the benchmark below `x` (ties count half), 0 to 100. `sortedAsc` must be ascending. */
export function percentileOf(sortedAsc: number[], x: number): number {
  let below = 0, equal = 0;
  for (const v of sortedAsc) { if (v < x) below++; else if (v === x) equal++; else break; }
  return ((below + 0.5 * equal) / sortedAsc.length) * 100;
}

export interface RosterPlayer {
  name: string;
  /** "IL" players are not counted. Default "active". */
  status?: "active" | "IL";
  history: PlayerHistory;
  /** A ready estimate (current form, issue #45). Absent: estimated from the last three seasons, as before. */
  estimate?: FormEstimate;
}
export interface PlayerAssessment {
  name: string;
  status: "active" | "IL";
  counted: boolean;
  confidence: Confidence;
  effectiveGames: number;
  seasonsUsed: string[];
  z: Record<Category, number> | null;
  note: string;
  /** What the estimate rests on (windows and games in each) and any minutes change. */
  basis?: PlayerBasis;
}
export interface CategoryAssessment {
  total: number;
  percentile: number;
  band: Band;
  /** FG% and FT%: the team's made / attempted (0 to 1), the same footing as the matchup. Other categories: the sum of category scores. */
  benchmark: { p15: number; median: number; p85: number };
}
export interface TeamAssessment {
  categories: Record<Category, CategoryAssessment>;
  players: PlayerAssessment[];
  /** Everything the result rests on, in plain words (the "receipts"). */
  assumptions: string[];
  engine_version: string;
}

const at = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;

/**
 * Where a roster stands in each category versus the simulated league.
 * Every active player counts, bench included (issue #209); IL players are not counted. A roster slot with no usable data counts as an average rostered player
 * (the mean of the simulated pool in each category) and is labelled as such. Punt detection is NOT included yet.
 */
export function assessTeam(
  roster: RosterPlayer[],
  baseline: LeagueBaselines,
  benchmark: Benchmark,
  opts: { reference: string; current?: string; cutoffs?: Cutoffs; /** Replaces the three-season wording when rosters carry `estimate`. */ basisNote?: string },
): TeamAssessment {
  const cut = opts.cutoffs ?? DEFAULT_CUTOFFS;
  const spots = benchmark.lineupSlots;
  const zero = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<Category, number>;
  const rows = roster.map((r) => {
    const est: FormEstimate = r.estimate ?? estimateAverages(r.history, opts.reference, { current: opts.current });
    const z = est.averages ? categoryZ(est.averages, baseline) : null;
    const status = r.status ?? "active";
    const value = fantasyValueOf(z ?? benchmark.poolMean); // Fantasy Value (issue #127)
    return { r, est, z, status, value };
  });
  // Issue #209: every active player counts (bench included), not only the best `spots`.
  const actives = rows.filter((x) => x.status === "active").sort((a, b) => b.value - a.value);
  const counted = new Set(actives);
  const assumptions: string[] = [];
  const players: PlayerAssessment[] = rows.map((x) => {
    let note = "";
    const rk = x.est.basis?.rookie;
    if (x.status === "IL") note = "On IL: not counted.";
    else if (rk?.counted_as === "average") note = `Rookie: counted as last season's average player until ${dayLabel(rk.until!)}, then his own games fade in.`;
    else if (rk) note = `Rookie: his ${x.est.basis!.games.season} game${x.est.basis!.games.season === 1 ? "" : "s"} fade in over last season's average player (fully his own at 15 games; 25 for steals, blocks and threes).`;
    else if (x.est.confidence === "none") note = "No NBA data (rookie or no recent games): counted as an average rostered player.";
    else if (x.est.currentSeasonOnly) note = `No completed NBA seasons: judged on this season only (${x.est.effectiveGames.toFixed(0)} games, ${x.est.seasonsUsed[0]}). Small sample, treat with care.`;
    else if (x.est.basis?.few_games) note = sentence(lowConfidenceNote(x.est.basis)!);
    else if (x.est.basis?.missed_season) note = missedSeasonNote(x.est.basis)!;
    else if (x.est.confidence === "low") note = `Small sample (${x.est.effectiveGames.toFixed(0)} effective games): treat with care.`;
    else if (x.est.basis?.role_change) note = roleNote(x.est.basis.role_change);
    else if (!x.est.basis && !x.est.seasonsUsed.includes(opts.reference)) note = `Estimated from ${x.est.seasonsUsed.join(", ")}; he did not play ${opts.reference}.`;
    return {
      name: x.r.name, status: x.status, counted: x.status === "active" && counted.has(x),
      confidence: x.est.confidence, effectiveGames: x.est.effectiveGames, seasonsUsed: x.est.seasonsUsed, z: x.z, note,
      ...(x.est.basis ? { basis: x.est.basis } : {}),
    };
  });
  const sums = { ...zero };
  for (const x of actives) for (const c of CATEGORIES) sums[c] += x.z ? x.z[c] : benchmark.poolMean[c];
  if (benchmark.ratesAsRates) {
    // FG% and FT% by the team's rate, made / attempted over the active roster (a missing player shoots like the average drafted player).
    const avg = benchmark.poolMeanShots!;
    const shots = (x: (typeof rows)[number]) => (x.est.averages
      ? { fgm: x.est.averages.fgm ?? x.est.averages.fga * x.est.averages.fg_pct, fga: x.est.averages.fga, ftm: x.est.averages.ftm ?? x.est.averages.fta * x.est.averages.ft_pct, fta: x.est.averages.fta }
      : avg);
    const lineup = actives.map(shots);
    for (let i = 0; i < spots - lineup.length; i++) lineup.push(avg);
    for (const [c, made, att] of RATE_CATEGORIES) {
      const a = lineup.reduce((t, x) => t + x[att], 0);
      sums[c] = a > 0 ? lineup.reduce((t, x) => t + x[made], 0) / a : 0;
    }
  }
  const empty = spots - Math.min(spots, actives.length);
  if (!benchmark.ratesAsRates) for (let i = 0; i < empty; i++) for (const c of CATEGORIES) sums[c] += benchmark.poolMean[c];
  else for (let i = 0; i < empty; i++) for (const c of CATEGORIES) if (c !== "FG%" && c !== "FT%") sums[c] += benchmark.poolMean[c];
  if (empty > 0) assumptions.push(`${empty} empty roster spot(s) counted as an average rostered player.`);
  const currentOnly = players.filter((p) => p.counted && rows.find((x) => x.r.name === p.name)?.est.currentSeasonOnly).length;
  if (currentOnly > 0) assumptions.push(`${currentOnly} player(s) with no completed NBA seasons are judged on this season only; small samples can swing.`);
  const noData = players.filter((p) => p.counted && p.confidence === "none").length;
  if (noData > 0) assumptions.push(`${noData} player(s) with no NBA data counted as an average rostered player.`);
  assumptions.push(
    opts.basisNote ?? `Players are estimated from their last three seasons, weighted by recency (${RECENCY_WEIGHTS.join(" / ")}) and games played (capped at ${GAMES_CAP} per season). Aging and role changes are not modelled.`,
    `Benchmark: ${benchmark.settings.teams} teams x ${benchmark.settings.rosterSpots} roster spots, ${benchmark.leagues} simulated snake drafts, each pick one of the best ${benchmark.pickWeights.length} remaining. Positions are ignored.`,
    `Season-long strength, not this week: every active player on each team is summed, bench included (${spots} roster spots; IL players left out). No schedule, game counts or luck are included, so a category's band can differ from this week's matchup win chance, most when a heavy or light week of games or luck is involved.`,
    "Daily lineup limits are not modelled.",
    ...(benchmark.ratesAsRates ? ["FG% and FT% are ranked by the team's rate (made / attempted over the active roster), the same footing the weekly matchup uses, not by a sum of per-player scores."] : []),
    `Bands by percentile among simulated teams: elite >= ${cut.elite}, strong >= ${cut.strong}, neutral >= ${cut.neutral}, otherwise weak.`,
  );
  const categories = {} as Record<Category, CategoryAssessment>;
  for (const c of CATEGORIES) {
    const b = benchmark.teamSums[c];
    const percentile = percentileOf(b, sums[c]);
    categories[c] = { total: sums[c], percentile, band: bandFor(percentile, cut), benchmark: { p15: at(b, 15), median: at(b, 50), p85: at(b, 85) } };
  }
  return { categories, players, assumptions, engine_version: ENGINE_VERSION };
}
