import type { Snapshot } from "./snapshot";
import { resolvePlayer } from "./snapshot";
import { estimateForm, seasonGamesOf, splitsFor } from "./recent";
import { seasonLabel, startYear } from "./history";
import { DEFAULT_WEEK_GAMES, LUCK_REFERENCE_SLOTS, type EachCategory } from "./matchup";
import {
  anyTotals, baseOf, buildAnyBaseline, categoryDefinition, isLowerCategory, neededStats, parseCategories, parseWeights, pointsOf,
  simulateAny, simulatePoints, STANDARD_NINE, untrackedScoring, type AnyPlayer, type AnyTotals, type Baseline, type BaseKey,
  type PlayerBase, type Weights,
} from "./anycat";
import { BASE_LUCK_CORRELATION, BASE_LUCK_SHARE, LUCK_STATS, type LuckStat } from "./lucktable";
import { parsePositions, parseSlots, type Slots } from "./lineup";
import { DEFAULT_PICK_WEIGHTS, mulberry32, pickIndex } from "./simulate";
import { formatOf } from "./eachcat";

/**
 * Draft help (ANA-11, ADR 0005): at your pick in a live snake draft, which of the best available players raises your
 * season-long week win chance most.
 *
 * 1. Shortlist: the best `candidates` available players by measured value. Category leagues: each category's score is
 *    weighted by how much of a weekly gap in it is skill rather than luck (weight = spread between players / sqrt(spread^2 +
 *    weekly luck^2), the luck from the engine's measured base-stat luck). Points leagues: fantasy points per game.
 * 2. For each candidate, put him on your roster and finish the draft `leagues` times. Leaguemates take one of the best few
 *    left by plain value (equal category weights, the nightly rankings table's method; points: points per game); your own
 *    later picks take one of the best few by measured value. Every candidate sees the same random draws (common random
 *    numbers), so a difference comes from the player.
 * 3. Score each finished league: your lineup (by the league's slots when every player's positions are known, else the best N)
 *    against the other teams, `weeks` simulated weeks at a flat games-per-week, with the measured weekly luck.
 * 4. Report each candidate's number, the gap to the best with its simulation noise, and the candidates tied with the best.
 *
 * Read-only; every number is a difference between simulations. Rookies (no NBA line) are not valued.
 */

export interface DraftPlayerRef { name: string; positions?: string | string[] }
export interface DraftInput {
  league: {
    teams: number; roster_spots: number; slots?: string[]; categories?: string[]; format?: string; tie_value?: number;
    scoring?: Record<string, number>;
  };
  draft: {
    /** Your place in the first round (1 = first pick). */
    my_slot: number;
    /** Every pick made so far, in order (names as the draft room shows them). */
    picks: (string | DraftPlayerRef)[];
    /** The draft room's available list with positions. Optional: without it every undrafted player in the data is available. */
    available?: DraftPlayerRef[];
    /** Positions of the players you have drafted, by name, when the draft room shows them. */
    my_positions?: Record<string, string | string[]>;
    /** Players scored at this pick. Default 10. */
    candidates?: number;
    /** Finished drafts per candidate. Default 120. */
    leagues?: number;
    /** Simulated weeks per finished draft. Default 150. */
    weeks?: number;
    seed?: number;
  };
  /** Season the values rest on (default: the snapshot's reference season). */
  reference?: string;
}

export interface DraftCandidate {
  rank: number; name: string; positions?: string[];
  /** Measured value (shortlist order) and plain value (equal weights), in z units; points leagues: fantasy points per game. */
  measured_value: number; plain_value: number;
  /** One-win and points leagues: season-long week win chance in percent. Each-category leagues: expected categories won a week. */
  score: number;
  /** score minus the best candidate's score (0 for the best), and the simulation noise of that gap (one standard error). */
  gap: number; gap_noise: number;
  /** Inside two standard errors of the best: shown as tied with it. */
  tied_with_best: boolean;
  /** Share of the finished drafts in which this player would still be there at your next pick (if you pass on him now). */
  there_next_pick?: number;
}
export interface DraftHelpOutput {
  kind: "draft_help";
  pick: { overall: number; round: number; your_next: number | null; picks_until_next: number | null };
  scored_by: "week_win_pct" | "expected_categories" | "week_win_pct_points";
  categories_used?: string[];
  /** Category leagues: each category's measured weight (the strongest = 1). */
  weights?: Record<string, number>;
  candidates: DraftCandidate[];
  /** The best candidate and everyone tied with him (names). */
  top_choice: string; tie_group: string[];
  your_roster: { name: string; valued: boolean }[];
  not_valued: string[];
  lineup: "slots" | "best_n";
  sims: { leagues: number; weeks: number; candidates: number; ms: number };
  assumptions: string[];
  warnings: string[];
  say: string;
}

interface Pl {
  id: number; name: string; base: PlayerBase; plain: number; measured: number; positions?: string[];
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Team of `pickIndex` (0-based overall pick) in a snake draft. */
export function snakeTeam(pick: number, teams: number): number {
  const round = Math.floor(pick / teams), k = pick % teams;
  return round % 2 === 0 ? k : teams - 1 - k;
}

/**
 * Measured category weights (G-score style): weight = between-player spread / sqrt(spread^2 + luck^2), both per player per
 * game, the strongest category = 1. Luck: a typical team (13 average pool players, 3.4 games each) gets the engine's measured
 * base-stat luck (share x total, correlated); a counting category's luck is the sum of its parts', a ratio's by the delta
 * method; spread over 13 independent players gives the per-player figure. Double- and triple-doubles: binomial per game.
 */
export function measuredWeights(codes: string[], pool: PlayerBase[], bl: Baseline): Record<string, number> {
  const n = LUCK_REFERENCE_SLOTS, g = DEFAULT_WEEK_GAMES;
  const meanBase = {} as Record<BaseKey, number>;
  for (const k of Object.keys(pool[0]!) as BaseKey[]) meanBase[k] = pool.reduce((s, p) => s + p[k], 0) / pool.length;
  const T = (k: BaseKey) => meanBase[k] * n * g;
  const idx = new Map<string, number>(LUCK_STATS.map((s, i) => [s, i]));
  const sd = (k: BaseKey) => (idx.has(k) ? BASE_LUCK_SHARE[k as LuckStat] * T(k) : 0);
  const cov = (a: BaseKey, b: BaseKey): number => {
    if (a === "dd" || a === "td") return a === b ? n * g * meanBase[a] * (1 - meanBase[a]) : 0;
    if (b === "dd" || b === "td") return 0;
    return sd(a) * sd(b) * BASE_LUCK_CORRELATION[idx.get(a)!]![idx.get(b)!]!;
  };
  type Lin = Partial<Record<BaseKey, number>>;
  const covLin = (x: Lin, y: Lin) => {
    let s = 0;
    for (const [a, wa] of Object.entries(x) as [BaseKey, number][]) for (const [b, wb] of Object.entries(y) as [BaseKey, number][]) s += wa * wb * cov(a, b);
    return s;
  };
  const linT = (x: Lin) => (Object.entries(x) as [BaseKey, number][]).reduce((s, [k, w]) => s + w * T(k), 0);
  const raw: Record<string, number> = {};
  for (const c of codes) {
    const d = categoryDefinition(c);
    let teamSd: number, perPlayer: number;
    if (!d.den) {
      teamSd = Math.sqrt(Math.max(0, covLin(d.num, d.num)));
      perPlayer = teamSd / (Math.sqrt(n) * g);
    } else {
      const N = linT(d.num), D = linT(d.den);
      const r = D > 0 ? N / D : 0;
      const v = D > 0 ? (covLin(d.num, d.num) - 2 * r * covLin(d.num, d.den) + r * r * covLin(d.den, d.den)) / (D * D) : 0;
      perPlayer = Math.sqrt(Math.max(0, v)) * D / (Math.sqrt(n) * g);
    }
    const sb = bl[c]!.std;
    raw[c] = sb / Math.sqrt(sb * sb + perPlayer * perPlayer);
  }
  const top = Math.max(...Object.values(raw));
  return Object.fromEntries(codes.map((c) => [c, raw[c]! / top]));
}

/** Per-category z of a player (higher always better), as anyValue sums them. */
function zOf(base: PlayerBase, c: string, bl: Baseline): number {
  const d = categoryDefinition(c), b = bl[c]!;
  const lin = (x: Partial<Record<BaseKey, number>>) => (Object.entries(x) as [BaseKey, number][]).reduce((s, [k, w]) => s + w * base[k], 0);
  const z = d.den ? (lin(d.num) - b.ratio! * lin(d.den)) / b.std : (lin(d.num) - b.mean) / b.std;
  return isLowerCategory(c) ? -z : z;
}

export interface DraftValues {
  players: Pl[]; codes: string[]; points?: Weights; weights?: Record<string, number>; each?: EachCategory; formatNote?: string; untracked: string[];
}

/** Everyone in the data valued on rest-of-season form, plain and measured, for this league. */
export function draftValues(input: Pick<DraftInput, "league" | "reference">, snapshot: Snapshot): DraftValues {
  const { league } = input;
  const points = league.scoring ? parseWeights(league.scoring) : undefined;
  const codes = points ? Object.keys(points) : league.categories ? parseCategories(league.categories) : [...STANDARD_NINE];
  const fmt = formatOf(league);
  const reference = input.reference ?? snapshot.reference_season;
  const current = seasonLabel(startYear(reference) + 1);
  const recent = splitsFor(snapshot.recent, current);
  const seasonGames = seasonGamesOf(snapshot.players, current);
  const needed = neededStats(codes);
  const est: { id: number; name: string; base: PlayerBase; gp: number; mpg: number }[] = [];
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current, horizon: "rest_of_season", recent, seasonGames });
    if (!e.averages) continue;
    let base: PlayerBase;
    try { base = baseOf({ ...e.averages, min: e.averages.min ?? 0 }, needed); } catch { continue; }
    est.push({ id: p.id, name: p.name, base, gp: e.effectiveGames, mpg: e.averages.min ?? 0 });
  }
  const poolSize = league.teams * league.roster_spots;
  let players: Pl[];
  let weights: Record<string, number> | undefined;
  if (points) {
    players = est.map((x) => { const v = pointsOf(points, x.base); return { id: x.id, name: x.name, base: x.base, plain: v, measured: v }; });
  } else {
    const bl = buildAnyBaseline(est, codes, poolSize);
    const top = [...est].sort((a, b) => b.gp * b.mpg - a.gp * a.mpg).slice(0, poolSize).map((x) => x.base);
    weights = measuredWeights(codes, top, bl);
    players = est.map((x) => {
      let plain = 0, measured = 0;
      for (const c of codes) { const z = zOf(x.base, c, bl); plain += z; measured += weights![c]! * z; }
      return { id: x.id, name: x.name, base: x.base, plain, measured };
    });
  }
  return {
    players, codes, ...(points ? { points } : {}), ...(weights ? { weights } : {}), ...(fmt.each ? { each: fmt.each } : {}),
    ...(fmt.note ? { formatNote: fmt.note } : {}), untracked: league.scoring ? untrackedScoring(league.scoring) : [],
  };
}

const nameOf = (r: string | DraftPlayerRef) => (typeof r === "string" ? r : r.name);

export function draftHelp(input: DraftInput, snapshot: Snapshot): DraftHelpOutput {
  const t0 = Date.now();
  const { league, draft } = input;
  const { teams, roster_spots } = league;
  if (!Number.isInteger(teams) || teams < 4 || teams > 30) throw new Error("league.teams must be a whole number from 4 to 30");
  if (!Number.isInteger(roster_spots) || roster_spots < 5 || roster_spots > 20) throw new Error("league.roster_spots must be a whole number from 5 to 20");
  if (!draft || !Number.isInteger(draft.my_slot) || draft.my_slot < 1 || draft.my_slot > teams) throw new Error(`draft.my_slot must be your first-round pick, 1 to ${teams}`);
  if (!Array.isArray(draft.picks)) throw new Error("draft.picks must list every pick made so far, in order ([] before the first pick)");
  const total = teams * roster_spots;
  const me = draft.my_slot - 1;
  const now = draft.picks.length;
  if (now >= total) throw new Error("the draft is over: every roster spot is filled");
  if (snakeTeam(now, teams) !== me) {
    let k = now; while (k < total && snakeTeam(k, teams) !== me) k++;
    throw new Error(`pick ${now + 1} is not yours: your next pick is ${k + 1} (${k - now} picks from now). Ask again when you are on the clock.`);
  }
  const V = draftValues(input, snapshot);
  const assumptions: string[] = [], warnings: string[] = [];
  if (V.formatNote) warnings.push(`WARNING: ${V.formatNote}`);
  if (V.untracked.length) assumptions.push(`Scoring stats we have no data for are left out: ${V.untracked.join(", ")}.`);
  const byId = new Map(V.players.map((p) => [p.id, p]));

  // Picks so far: who is gone, and your roster. A name not in the data (a rookie) takes nothing from the pool.
  const taken = new Set<number>();
  const rosters: (Pl | null)[][] = Array.from({ length: teams }, () => []);
  const notValued: string[] = [];
  const myRoster: { name: string; valued: boolean }[] = [];
  draft.picks.forEach((r, i) => {
    const t = snakeTeam(i, teams);
    const m = resolvePlayer(nameOf(r), snapshot.players);
    const p = m.status === "matched" ? byId.get(m.player.id) : undefined;
    if (p) taken.add(p.id);
    rosters[t]!.push(p ?? null);
    if (t === me) { myRoster.push({ name: p?.name ?? nameOf(r), valued: Boolean(p) }); if (!p) notValued.push(nameOf(r)); }
  });

  // Positions: your drafted players' and the available list's, when the draft room shows them.
  const pos = new Map<number, string[]>();
  const setPos = (name: string, raw: string | string[] | undefined) => {
    const m = resolvePlayer(name, snapshot.players);
    const ps = parsePositions(raw);
    if (m.status === "matched" && ps) pos.set(m.player.id, ps);
  };
  for (const [n, raw] of Object.entries(draft.my_positions ?? {})) setPos(n, raw);
  for (const r of draft.picks) if (typeof r !== "string" && r.positions) setPos(r.name, r.positions);
  let availableIds: Set<number> | undefined;
  if (draft.available?.length) {
    availableIds = new Set();
    for (const a of draft.available) {
      const m = resolvePlayer(a.name, snapshot.players);
      if (m.status === "matched" && byId.has(m.player.id) && !taken.has(m.player.id)) { availableIds.add(m.player.id); if (a.positions) setPos(a.name, a.positions); }
    }
  }
  const slotList = league.slots ? parseSlots(league.slots) : undefined;
  const nSlots = slotList?.length ?? roster_spots;

  // Undrafted pool, in both orders; the replacement level (the last player a league this size drafts) stands in for a
  // pick that is not in the data.
  const free = V.players.filter((p) => !taken.has(p.id) && (!availableIds || availableIds.has(p.id)));
  const byPlain = [...V.players].sort((a, b) => b.plain - a.plain);
  const repl = byPlain[Math.min(byPlain.length - 1, total - 1)]!;
  const stand = (p: Pl | null): Pl => p ?? { ...repl, id: -1, name: "replacement level" };
  const nCand = Math.max(1, Math.min(draft.candidates ?? 10, free.length));
  const cands = [...free].sort((a, b) => b.measured - a.measured).slice(0, nCand);
  if (cands.length === 0) throw new Error("no available player is in the data");
  // Positions for your lineup: only when the league has slots and every player you could field has positions.
  const remainingPicks = total - now;
  const keep = Math.min(free.length, remainingPicks + 3 * teams);
  const poolPlain = [...free].sort((a, b) => b.plain - a.plain).slice(0, keep);
  const poolMeas = [...free].sort((a, b) => b.measured - a.measured).slice(0, keep);
  const simPool = [...new Set([...poolPlain, ...poolMeas, ...cands])];
  const useSlots = Boolean(slotList) && rosters[me]!.every((p) => p !== null && pos.has(p.id)) && simPool.every((p) => pos.has(p.id));
  const mySlots: Slots = useSlots ? slotList! : nSlots;
  if (slotList && !useSlots) assumptions.push(`Your lineup is the best ${nSlots} players, positions not checked: positions were not given for every player (give the draft room's available list with positions to use the league's slots).`);
  if (useSlots) assumptions.push(`Your lineup is filled by the league's slots (${slotList!.join(" ")}), positions from the draft room; leaguemates' lineups are their best ${nSlots}, positions not checked.`);

  const leagues = Math.max(4, Math.min(draft.leagues ?? 120, 2000));
  const weeks = Math.max(10, Math.min(draft.weeks ?? 150, 5000));
  const seed = draft.seed ?? 1;
  const g = DEFAULT_WEEK_GAMES;
  const asAny = (p: Pl, mine: boolean): AnyPlayer => ({ base: p.base, games: g, value: p.plain, ...(mine && useSlots && pos.has(p.id) ? { positions: pos.get(p.id) } : {}) });
  const nextMine = (() => { let k = now + 1; while (k < total && snakeTeam(k, teams) !== me) k++; return k < total ? k : null; })();

  const score = (myList: Pl[], opps: Pl[][], s: number): number => {
    const mine = anyTotals(myList.map((p) => asAny(p, true)), mySlots);
    const o: AnyTotals[] = opps.map((r) => anyTotals(r.map((p) => asAny(p, false)), nSlots));
    if (V.points) return 100 * simulatePoints(mine, o, V.points, { weeks, seed: s, slots: nSlots }).weekWin;
    const r = simulateAny(mine, o, V.codes, { weeks, seed: s, slots: nSlots, ...(V.each ? { eachCategory: V.each } : {}) });
    return V.each ? r.each!.score : 100 * r.weekWin;
  };

  const plainOrder = [...simPool].sort((a, b) => b.plain - a.plain);
  const measOrder = [...simPool].sort((a, b) => b.measured - a.measured);
  const results: number[][] = cands.map(() => []);
  const thereNext: number[] = cands.map(() => 0);
  for (let l = 0; l < leagues; l++) {
    for (let ci = 0; ci < cands.length; ci++) {
      const c = cands[ci]!;
      const rand = mulberry32(seed * 1_000_003 + l * 7919 + 17);
      const gone = new Set<number>([c.id]);
      const team = rosters.map((r) => r.map(stand));
      team[me]!.push(c);
      const pickFrom = (order: Pl[]): Pl => {
        // the k-th best not yet gone, k drawn from the pick weights
        const top: Pl[] = [];
        for (let i = 0; i < order.length && top.length < DEFAULT_PICK_WEIGHTS.length; i++) if (!gone.has(order[i]!.id)) top.push(order[i]!);
        const p = top[pickIndex(top.length, DEFAULT_PICK_WEIGHTS, rand)]!;
        gone.add(p.id);
        return p;
      };
      for (let k = now + 1; k < total; k++) {
        const t = snakeTeam(k, teams);
        team[t]!.push(pickFrom(t === me ? measOrder : plainOrder));
      }
      results[ci]!.push(score(team[me]!, team.filter((_, i) => i !== me), seed * 7 + l));
    }
  }
  // "Still there next pick": with the top-listed candidate taken now, does each other candidate survive the leaguemates' picks
  // until your next one? (Only their picks are replayed, with the same draws.)
  if (nextMine !== null) {
    for (let l = 0; l < leagues; l++) {
      const rand = mulberry32(seed * 1_000_003 + l * 7919 + 17);
      const gone = new Set<number>([cands[0]!.id]);
      for (let k = now + 1; k < nextMine; k++) {
        const top: Pl[] = [];
        for (let i = 0; i < plainOrder.length && top.length < DEFAULT_PICK_WEIGHTS.length; i++) if (!gone.has(plainOrder[i]!.id)) top.push(plainOrder[i]!);
        gone.add(top[pickIndex(top.length, DEFAULT_PICK_WEIGHTS, rand)]!.id);
      }
      cands.forEach((c, ci) => { if (ci > 0 && !gone.has(c.id)) thereNext[ci]!++; });
    }
  }

  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const means = results.map(mean);
  let best = 0;
  means.forEach((m, i) => { if (m > means[best]!) best = i; });
  const se = results.map((xs) => {
    const d = xs.map((x, l) => x - results[best]![l]!), md = mean(d);
    return Math.sqrt(d.reduce((s, x) => s + (x - md) ** 2, 0) / Math.max(1, d.length - 1) / d.length);
  });
  const round = (x: number) => (V.each ? r2(x) : r1(x));
  const out: DraftCandidate[] = cands.map((c, i) => ({
    rank: 0, name: c.name, ...(pos.has(c.id) ? { positions: pos.get(c.id) } : {}),
    measured_value: r2(c.measured), plain_value: r2(c.plain),
    score: round(means[i]!), gap: round(means[i]! - means[best]!), gap_noise: V.each ? r3(se[i]!) : r1(se[i]!),
    tied_with_best: i === best || means[best]! - means[i]! <= 2 * se[i]!,
    ...(nextMine !== null && i > 0 ? { there_next_pick: Math.round((100 * thereNext[i]!) / leagues) / 100 } : {}),
  }));
  const order = out.map((_, i) => i).sort((a, b) => means[b]! - means[a]!);
  const ranked = order.map((i, k) => ({ ...out[i]!, rank: k + 1 }));
  const tieGroup = ranked.filter((c) => c.tied_with_best).map((c) => c.name);
  const scoredBy: DraftHelpOutput["scored_by"] = V.points ? "week_win_pct_points" : V.each ? "expected_categories" : "week_win_pct";

  assumptions.push(
    V.points
      ? "Shortlist: the best available by fantasy points per game in your league's scoring."
      : "Shortlist: the best available by measured value: each category counts by how much of a weekly gap in it is skill rather than luck (`weights`). A backtest on past seasons found this drafts better head-to-head teams than equal weights.",
    `Each candidate: the rest of the draft finished ${leagues} times with him on your roster. Leaguemates take one of the best few left by ${V.points ? "points per game" : "plain value (equal category weights, the nightly rankings' method)"}; your later picks one of the best few by ${V.points ? "points per game" : "measured value"}. Every candidate sees the same random draws.`,
    `Each finished league: your team against the others over ${weeks} simulated weeks at ${g} games per player, with the measured weekly luck. Values are rest-of-season form (before opening night: last season).`,
    "Not modelled: real drafters follow host rankings and ADP, not our values; future injuries; trades and role changes after the draft. Rookies have no NBA line and are not valued.",
  );
  if (V.points) assumptions.push("Points leagues: in the back-test (docs/draft-help.md) the simulation's pick was not clearly better than simply taking the best available by points per game (+2 week-win points on average over three seasons, inside the noise). Treat the candidates inside a few points of each other as equal.");
  if (notValued.length) warnings.push(`Not in the data (not valued): ${notValued.join(", ")}. Each is counted as a replacement-level player.`);
  const unit = V.points || !V.each ? "week win chance" : "expected categories won a week";
  const tieText = tieGroup.length > 1 ? `; ${tieGroup.slice(1).join(", ")} ${tieGroup.length === 2 ? "is" : "are"} within the noise of him` : "";
  const say = `Pick ${now + 1}: ${ranked[0]!.name} adds the most to your season-long ${unit}${tieText}. Numbers are simulated drafts and weeks, not a guarantee.`;
  return {
    kind: "draft_help",
    pick: { overall: now + 1, round: Math.floor(now / teams) + 1, your_next: nextMine === null ? null : nextMine + 1, picks_until_next: nextMine === null ? null : nextMine - now },
    scored_by: scoredBy, ...(V.points ? {} : { categories_used: V.codes }),
    ...(V.weights ? { weights: Object.fromEntries(Object.entries(V.weights).map(([k, v]) => [k, r2(v)])) } : {}),
    candidates: ranked, top_choice: ranked[0]!.name, tie_group: tieGroup,
    your_roster: myRoster, not_valued: notValued, lineup: useSlots ? "slots" : "best_n",
    sims: { leagues, weeks, candidates: cands.length, ms: Date.now() - t0 },
    assumptions, warnings, say,
  };
}
