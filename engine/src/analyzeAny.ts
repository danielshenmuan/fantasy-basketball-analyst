import {
  anyTotals, anyValue, plusAny, pointsOf, simulatePoints, type PointsSide, type Weights, baseOf, categoryValue, isLowerCategory, buildAnyBaseline, neededStats, scaledAny, simulateAny, typicalAnyOpponents,
  type AnyPlayer, type AnyTotals, type AnySide, type Baseline, type BaseKey, type BaseTotals, type PlayerBase,
} from "./anycat";
import {
  asOfOf, beforePlayoffs, tradeStart, realWeeks, realSetup, realOpponentsNote, openSpotValue, horizonWording, matchupPeriod, movePeriods, periodsNote, dailyMoves, dailyWording, lineupSetting, seasonSetup, parsePunt, withScheduleDays, liveWaiverOf, resolveList, sitOne, tradeWith, untilSeasonEnd, waiverWith, type WaiverGuard, type AnalyzeInput, type MoveSetup, type NameResult, type PlayerGames, type PlayerRef,
  type TradeOutput, type WaiverOutput,
  leftOutWarnings, percentileBasis, type PercentileBasis,
  playersBasis, testPool, injuredList,
  leaguemateRosters, opponentsText,
} from "./analyze";
import { anyStatusOps, classifyWith, DEFAULT_TEST_ADDS, type AnyStatusSide, type CategoryStatus } from "./catstatus";
import { resolveAvailability } from "./pool";
import { addDays, gamesWithAvailability } from "./availability";
import { buildLineupCard } from "./card-lineup";
import { buildDailyStreamingCard } from "./card-streaming";
import { buildMatchupCard, whatIfLine } from "./card";
import { PERIOD_LUCK_NOTE, periodLuck } from "./period";
import { moveDays, opponentDays, runDaily, typicalOpponentDays, type DailyEngine } from "./daily";
import { gtdChecks, type GtdCheck } from "./gtd";
import { liveMoveInput, liveMoveScore, livePlanInput } from "./livewaiver";
import { afterMatchup, dropGuard, weeksAfter, DROP_COST_WEEKS } from "./dropguard";
import type { Slots } from "./lineup";
import { countedGames, countedLeft, outQuestion, resolveSide, type OutQuestion } from "./sideutil";
import { blendWeight } from "./baseline";
import { seasonLabel, startYear } from "./history";
import { estimateForm, formNote, seasonGamesOf, splitsFor, type Horizon, type PlayerBasis } from "./recent";
import { prepareSoFar, type SoFarSide } from "./sofar";
import { ATTEMPTS_ESTIMATE_NOTE, FRESH_WEEK_NOTE, bankedShooting, liveScoreOf, liveScoreRead, type LiveScore } from "./banked";
import { DEFAULT_WEEKS, DEFAULT_WEEK_GAMES, luckScale, mondayOf } from "./matchup";
import type { Entry, MoveEnv, ScoreEngine, WeekEnv } from "./moves";
import { resolvePlayer, scheduleWeeks, type Snapshot } from "./snapshot";
import type { Band } from "./types";
import { eachOut, formatOf, r2, type EachCategoryOut } from "./eachcat";

/** Banked stats for a week under way, in base stats (made and attempted shots, not percentages). Missing stats count as 0. */
export type AnyBanked = Partial<Record<BaseKey, number>>;

export interface AnyMatchupOutput {
  week_start: string | null;
  /** Issue #76: your players tagged GTD / DTD / Q with a game to decide (category and points leagues, issue #121). */
  gtd?: GtdCheck[];
  /** Every player named in the request: what he is valued on (issue #45). */
  players_basis?: Record<string, PlayerBasis>;
  /** Only when the matchup period is longer than a week (issue #43): the whole period modelled. */
  matchup_period?: { start: string; end: string; days: number };
  games_source: "schedule" | "assumed";
  schedule_incomplete: boolean;
  opponent: "typical" | "roster";
  lineup_slots: number;
  weeks: number;
  so_far_counted: boolean;
  /** How the live score was built: "exact" (made and attempted counts given), "estimated" (only FG% / FT% given: attempts estimated) or "fresh-week" (no usable live score: the whole week is simulated from 0-0); "not_started" (issue #89) when the period starts after as_of and no live score was given. */
  live_score: LiveScore;
  /** Issue #74: `as_of` is after the matchup period: its final (with so_far) or the next period shown. Say `note` first. */
  period_over?: import("./periodover").PeriodOver;
  /** Issue #63: what was missing, unknown or did not add up in `so_far` (each also in `warnings`). Say these before the numbers. */
  so_far_notes?: string[];
  /** The league's categories, as codes. */
  categories_used: string[];
  /** Whole percent of simulated weeks you win each category outright. */
  categories: Record<string, number>;
  /** Whole percent of weeks you win more categories than the opponent, tie, and lose. */
  /** Points leagues only: average simulated week points (banked included) for you and for the opponent, and the margin. */
  expected_points?: { you: number; opponent: number; margin: number };
  week_win_pct: number;
  week_tie_pct: number;
  week_loss_pct: number;
  /** Each-category leagues (issue #51): the headline. Expected categories won, the most likely result and each category's tie chance. */
  each_category?: EachCategoryOut;
  /** Each-category leagues: the same result unrounded, every W-L-T result with its chance, for programs (the outlook samples it). */
  each_category_prob?: import("./matchup").EachCategoryResult;
  /** Whole percent of weeks you win exactly k categories, k = 0..N. */
  distribution_pct: number[];
  rosters: { you: PlayerGames[]; opponent?: PlayerGames[] };
  lineup_source: "user" | "recommended";
  recommended_lineup?: { players: { name: string; slot?: string }[]; week_win_pct: number; expected_categories_won?: number };
  availability_applied: boolean;
  /** Issue #164: non-IL players tagged OUT on either roster, and the one question to ask the user about them. */
  out_players?: OutQuestion;
  daily?: import("./daily").DailyOutput;
  /** Exact win chance (0 to 1), for programs. */
  week_win_prob: number;
  week_tie_prob: number;
  /**
   * Category leagues with a real opponent (issues #47, #54): each category decided, in play or swing, as in the nine-category
   * path, with the rule for each custom stat in docs/category-status.md. Absent in points leagues.
   */
  category_status?: { share_played: number; adds_tested: number; categories: CategoryStatus[] };
  /** The numbers an inline visual shows (see card.ts). */
  card: import("./card").MatchupCard;
  /** Daily-lock leagues (with `matchup.daily`): the daily lineup card, each player on each day left (see card-lineup.ts); `--lineup-card-html <file>` renders it. */
  lineup_card?: import("./card-lineup").LineupCard;
  /** With `matchup.daily.stream`: the streaming card, the engine's best streamer for the week (see card-streaming.ts); `--streaming-card-html <file>` renders it. */
  streaming_card?: import("./card-streaming").StreamingCard;
  names: NameResult[];
  assumptions: string[];
}

export interface AnyAnalyzeOutput {
  /** Issue #118: players given ESPN's published return date (Yahoo gives none). Say "ESPN return date" with each. */
  espn_return_dates?: import("./espn-return").EspnReturn[];
  /** ANA-206: players that came with no status and took ESPN's. */
  espn_statuses?: import("./espn-return").EspnStatus[];
  /** True: this league is scored on categories other than the standard nine. */
  custom_categories: true;
  categories_used: string[];
  snapshot: { generated_at: string; reference_season: string };
  league: AnalyzeInput["league"];
  names: NameResult[];
  /** Players left out because their name was not found or could be more than one player. Mention these first, ahead of any number. */
  warnings: string[];
  /** Strongest to weakest: where your expected week total stands among typical teams (no luck). */
  /** Absent when `league_rank.source` is "leaguemates" (issue #210). */
  ranking?: { category: string; band: Band; percentile: number }[];
  /** Points leagues: the stat weights, and where your expected week sits among typical teams (no luck). */
  points?: { weights: Weights; expected_week_points: number; percentile: number; band: Band };
  /** What every percentile here is measured against (issue #34). Say `say` before quoting any percentile. */
  percentile_basis?: PercentileBasis;
  assumptions: string[];
  matchup?: AnyMatchupOutput;
  waiver?: WaiverOutput;
  trade?: TradeOutput;
  outlook?: import("./outlook").OutlookOutput;
  /** The numbers the team-check card shows (see card.ts). */
  team_card?: import("./card").TeamCheckCard;
  /** Issue #98: with a stated punt (top-level `punt`), the team counted over the kept categories. */
  punt_view?: import("./teampunt").TeamPuntView;
  /** Issue #99: your whole roster ranked among your leaguemates (or typical teams fielded day by day). */
  league_rank?: import("./leaguerank").LeagueRank;
}

const band = (p: number): Band => (p >= 85 ? "elite" : p >= 60 ? "strong" : p >= 40 ? "neutral" : "weak");
const OPTIONAL_FIELD: Partial<Record<BaseKey, string>> = { fg3a: "fg3a", oreb: "oreb", dreb: "dreb", pf: "pf", dd: "dd_rate", td: "td_rate" };

/** Refuse early, and say why, when the data file lacks a stat the league's categories need. */
function requireData(snapshot: Snapshot, codes: string[]): void {
  for (const k of neededStats(codes)) {
    const f = OPTIONAL_FIELD[k];
    if (f && !snapshot.players.some((p) => p.seasons.some((s) => (s.averages as unknown as Record<string, number | undefined>)[f] !== undefined)))
      throw new Error(`the data file has no ${f} yet, which this league's categories need. It is added by the nightly update; try again after it runs.`);
  }
}

function mixBaseline(a: Baseline, b: Baseline, w: number): Baseline {
  return Object.fromEntries(Object.keys(a).map((c) => {
    const x = a[c]!, y = b[c]!;
    return [c, { mean: (1 - w) * x.mean + w * y.mean, std: (1 - w) * x.std + w * y.std, ...(x.ratio !== undefined ? { ratio: (1 - w) * x.ratio + w * (y.ratio ?? x.ratio) } : {}) }];
  }));
}

/** Everyone in the data valued on current form for `horizon`, as in the nine-category path, with a ranking value for this league's categories. */
function estimateAll(snapshot: Snapshot, reference: string, current: string, valueOf: (b: PlayerBase) => number, horizon: Horizon): Map<number, Entry> {
  const out = new Map<number, Entry>();
  const recent = splitsFor(snapshot.recent, current), seasonGames = seasonGamesOf(snapshot.players, current);
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current, horizon, recent, seasonGames });
    if (!e.averages) continue;
    const base = baseOf(e.averages, []);
    out.set(p.id, { id: p.id, name: p.name, averages: e.averages, team: p.team, value: valueOf(base), confidence: e.confidence, effectiveGames: e.effectiveGames, base, ...(e.basis ? { basis: e.basis } : {}) });
  }
  return out;
}

const engineFor = (codes: string[], weights?: Weights): ScoreEngine => ({
  codes,
  totals: (list, gamesOf, slots) => anyTotals(list.map((p) => ({ base: p.base!, games: gamesOf(p), value: p.value, positions: p.positions })), slots),
  plus: (a, b) => plusAny(a as AnyTotals, b as AnyTotals),
  simulate: (me, opps, o) => {
    if (weights) { const p = simulatePoints(me as AnyTotals, opps as AnyTotals[], weights, o); return { weekWin: p.weekWin, categories: Object.fromEntries(codes.map((c) => [c, 0])), expectedPoints: p.expectedMe }; }
    const r = simulateAny(me as AnyTotals, opps as AnyTotals[], codes, o);
    return { weekWin: r.weekWin, categories: r.categories, ...(r.puntWeekWin !== undefined ? { puntWeekWin: r.puntWeekWin } : {}), ...(r.each ? { each: r.each, categoryTies: r.categoryTies } : {}) };
  },
});

export function analyzeAny(input: AnalyzeInput, snapshotIn: Snapshot, codes: string[], weights?: Weights): AnyAnalyzeOutput {
  const snapshot = withScheduleDays(input, snapshotIn);
  const { teams, roster_spots } = input.league;
  requireData(snapshot, codes);
  const reference = input.reference ?? snapshot.reference_season;
  const current = seasonLabel(startYear(reference) + 1);
  const poolSize = teams * roster_spots;

  // League baseline from the reference season, blended with the season in progress by games played (D1).
  const seasonPool = (season: string) => {
    const out: { base: PlayerBase; gp: number; mpg: number }[] = [];
    for (const p of snapshot.players) {
      const s = p.seasons.find((x) => x.season === season);
      if (s && s.mpg > 0 && s.gp > 0) out.push({ base: baseOf({ ...s.averages, min: s.mpg }, []), gp: s.gp, mpg: s.mpg });
    }
    return out;
  };
  const refPool = seasonPool(reference), curPool = seasonPool(current);
  if (refPool.length < poolSize) throw new Error(`snapshot has only ${refPool.length} players for ${reference}; need at least ${poolSize}`);
  let baseline: Baseline = weights ? {} : buildAnyBaseline(refPool, codes, poolSize);
  const teamGames = input.team_games ?? curPool.reduce((m, p) => Math.max(m, p.gp), 0);
  const w = !weights && curPool.length >= poolSize ? blendWeight(teamGames) : 0;
  if (w > 0) baseline = mixBaseline(baseline, buildAnyBaseline(curPool, codes, poolSize), w);

  // A points league has one number per player: weighted points per game. Otherwise the sum of category scores.
  const valueOf = weights ? (b: PlayerBase) => pointsOf(weights, b) : (b: PlayerBase) => anyValue(b, codes, baseline);
  // Issue #45 (ADR 0004): this week's matchup and pickups on next-week form; the team check and trades on rest-of-season form.
  const pickHorizon: Horizon = input.basis_horizon ?? "pickup";
  const estimated = estimateAll(snapshot, reference, current, valueOf, pickHorizon);
  const pool = [...estimated.values()].sort((a, b) => b.value - a.value);
  if (pool.length < poolSize) throw new Error(`snapshot has only ${pool.length} players; need at least ${poolSize}`);
  const estimatedRos = pickHorizon === "rest_of_season" ? estimated : estimateAll(snapshot, reference, current, valueOf, "rest_of_season");
  const poolRos = estimatedRos === estimated ? pool : [...estimatedRos.values()].sort((a, b) => b.value - a.value);
  const recent = splitsFor(snapshot.recent, current);
  const engine = engineFor(codes, weights);
  const seed = input.seed ?? 1;
  const assumptions = [
    weights
      ? `This is a head-to-head points league. Points = ${Object.entries(weights).map(([c, x]) => `${x} x ${c}`).join(" + ")}. Players are valued on fantasy points per game (and so are typical opponents, wherever they stand in for leaguemates' real rosters); the side with more points in the week wins.`
      : `This league scores ${codes.join(", ")}. Players are valued on those categories only (and so are typical opponents, wherever they stand in for leaguemates' real rosters).`,
    `${formNote("rest_of_season", recent)} Positions are ignored. Week-to-week luck was measured on 2025-26 weekly results for each base stat (made and attempted shots, rebounds by kind, assists, steals, blocks, turnovers, fouls, minutes); double-doubles and triple-doubles are sampled game by game from each player's own rate.`,
    ...(w > 0 ? [`League baseline: ${Math.round((1 - w) * 100)}% ${reference}, ${Math.round(w * 100)}% ${current} (season blend after ${teamGames} games).`] : []),
  ];

  const scheduleWeek = (start: string) => scheduleWeeks(snapshot).find((x) => x.start === start);
  const gamesIn = (games: Record<string, number> | null) => (team?: string) => (games && team ? (games[team] ?? 0) : DEFAULT_WEEK_GAMES);
  const names: NameResult[] = [];

  // Team-check analogue: where your expected week sits among typical teams.
  const thisMonday = mondayOf(snapshot.generated_at);
  const wk0 = scheduleWeek(thisMonday);
  lineupSetting(input, input.matchup?.lineup_slots ?? input.waiver?.lineup_slots ?? input.trade?.lineup_slots); // checks the slot settings
  const myEntries = resolveList(input.roster, snapshot, estimatedRos, names);
  // Issue #209: every active player counts, bench included, on your team and on the typical teams alike.
  const myActive = myEntries.filter((e) => !e.il); // resolveList already leaves IL players out; kept explicit
  const counted0 = Math.max(roster_spots, myActive.length);
  // ANA-257: a season-long strength, as on the standard-nine path: every team plays an average week (not this week's
  // schedule), and an open roster spot counts as an average rostered player (the mean of the simulated draft pool),
  // where it used to count as nobody.
  const seasonGames = gamesIn(null);
  const typical0 = typicalAnyOpponents(poolRos as never, { teams, rosterSpots: roster_spots }, roster_spots, seasonGames, { leagues: 300, seed });
  const openSpots0 = Math.max(0, roster_spots - myActive.length);
  const fillers0: AnyPlayer[] = [];
  if (openSpots0 > 0) {
    const drafted = poolRos.slice(0, teams * roster_spots) as { base: PlayerBase; value: number }[];
    const mean = Object.fromEntries(Object.keys(drafted[0]!.base).map((k) => [k, drafted.reduce((t, p) => t + p.base[k as BaseKey], 0) / drafted.length])) as PlayerBase;
    const value = drafted.reduce((t, p) => t + p.value, 0) / drafted.length;
    for (let i = 0; i < openSpots0; i++) fillers0.push({ base: mean, games: seasonGames(), value });
  }
  const mine0 = anyTotals([...myActive.map((e) => ({ base: e.base!, games: seasonGames(e.team), value: e.value, positions: e.positions })), ...fillers0], counted0);
  const ranking = weights ? [] : codes.map((c) => {
    const mineV = categoryValue(c, mine0.t);
    const worse = typical0.filter((o) => (isLowerCategory(c) ? categoryValue(c, o.t) > mineV : categoryValue(c, o.t) < mineV)).length;
    const percentile = Math.round((100 * worse) / typical0.length);
    return { category: c, band: band(percentile), percentile };
  }).sort((a, b) => b.percentile - a.percentile);

  const out: AnyAnalyzeOutput = {
    custom_categories: true, categories_used: codes,
    snapshot: { generated_at: snapshot.generated_at, reference_season: snapshot.reference_season },
    league: input.league, names, ranking, assumptions, warnings: [],
    percentile_basis: percentileBasis({
      teams, leagues: 300, counted: myActive.length, week: false, daily: input.league.lineup_lock === "daily",
      il: input.roster.filter((r) => r.status === "IL").map((r) => { const h = resolvePlayer(r.name, snapshot.players); return h.status === "matched" ? h.player.name : r.name; }),
    }),
  };

  if (weights) {
    const mine = pointsOf(weights, mine0.t);
    const percentile = Math.round((100 * typical0.filter((o) => pointsOf(weights, o.t) < mine).length) / typical0.length);
    out.points = { weights, expected_week_points: Math.round(mine * 10) / 10, percentile, band: band(percentile) };
  }
  if (input.matchup) out.matchup = runAnyMatchup(input, snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, (snap) => {
    const w = { lineup_slots: input.matchup!.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
    return anyMoveSetup({ ...input, league: { ...input.league, lineup_lock: "daily" }, waiver: w, trade: undefined }, snap, codes, estimatedRos, poolRos, engine, seed, "rest_of_season");
  });
  if (input.waiver || input.trade) {
    // A points league has no categories to punt (issue #38): refuse a stated punt in plain words.
    for (const m of [input.waiver, input.trade]) parsePunt(m?.punt, codes, Boolean(weights));
    if (input.waiver) {
      // Issue #68: with a live score and daily lineups, this matchup's number per move, and the horizon after this matchup.
      const live = out.matchup ? liveWaiverOf(input, out.matchup, (add, drop, alts) =>
        liveMoveScore(runAnyMatchup(liveMoveInput(input, add, drop, alts), snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, undefined, true).daily, add.name, drop, alts),
      (adds, drops, o) => runAnyMatchup(livePlanInput(input, adds, drops, o), snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, undefined, true).daily?.stream_plan) : undefined;
      const snap = live ? afterMatchup(snapshot, live.periodEnd) : snapshot;
      // Issue #105: the rest-of-season drop guard for the group of adds, on the weeks after the waiver horizon.
      const rosGuard: WaiverGuard = (end, ids) => {
        const w = { lineup_slots: input.waiver!.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
        const ros = anyMoveSetup({ ...input, waiver: w, trade: undefined }, afterMatchup(snapshot, end), codes, estimatedRos, poolRos, engine, seed, "rest_of_season");
        return dropGuard(ros.env, resolveList(input.roster, snapshot, ros.estimated, []).filter((p) => ids.has(p.id)), ros.estimated, weeksAfter(snapshot, end, input.league.season_end));
      };
      out.waiver = waiverWith(input, snapshot, anyMoveSetup(input, snap, codes, estimated, pool, engine, seed, pickHorizon), out.matchup?.category_status?.categories, live, rosGuard);
    }
    if (input.trade) {
      // Issue #225: from the next week on.
      const t = tradeStart(input, snapshot);
      out.trade = tradeWith(t.input, t.snapshot, anyMoveSetup(t.input, t.snapshot, codes, estimatedRos, poolRos, engine, seed, "rest_of_season"));
    }
  }
  out.warnings = [...leftOutWarnings([out.names, out.matchup?.names, out.waiver?.names, out.trade?.names]), ...(out.matchup?.so_far_notes ?? []).map((n) => `WARNING: ${n}`)];
  return out;
}

function anyMoveSetup(
  input: AnalyzeInput, snapshot: Snapshot, codes: string[], estimated: Map<number, Entry>, pool: Entry[], engine: ScoreEngine, seed: number, horizonOf: Horizon,
): MoveSetup {
  const { teams, roster_spots } = input.league;
  const common = (input.waiver ?? input.trade)!;
  const { slots, slotList } = lineupSetting(input, common.lineup_slots);
  const horizon = Math.max(1, Math.min(4, common.horizon_weeks ?? 2));
  const simWeeks = common.weeks ?? 6000;
  const replacement = pool[teams * roster_spots - 1]!;
  const { trade: openSpot, waiver: waiverSpot } = openSpotValue(input, snapshot, pool, estimated);
  const scheduled = beforePlayoffs(input, untilSeasonEnd(input, movePeriods(input, scheduleWeeks(snapshot), mondayOf(snapshot.generated_at)).list)).slice(0, horizon);
  const assumptions: string[] = [`Categories scored: ${codes.join(", ")}.`, formNote(horizonOf, splitsFor(snapshot.recent, seasonLabel(startYear(input.reference ?? snapshot.reference_season) + 1)))];
  const useDaily = dailyMoves(input, snapshot, scheduled, assumptions);
  const real = leaguemateRosters(input, estimated, snapshot);
  // `p`: a matchup period longer than a week (issue #43): its last day and length, for the days, games and luck.
  // Issue #226: `rosters`: real teams to play against, instead of typical opponents from simulated drafts.
  const mk = (start: string | null, games: Record<string, number> | null, p?: { end: string; weeks: number }, rosters?: Entry[][]): WeekEnv => {
    const long = p && p.weeks !== 1 ? p : undefined;
    const gamesFor = (team?: string) => (games && team ? (games[team] ?? 0) : DEFAULT_WEEK_GAMES);
    const gamesOf = (e: Entry) => (e.avail && start && games ? gamesWithAvailability(snapshot, e.team, start, gamesFor(e.team), e.avail, long?.end).games : gamesFor(e.team));
    const daily = useDaily ? moveDays(snapshot, start, gamesFor, long ? Math.round(long.weeks * 7) : 7) : undefined;
    return { start, gamesFor, gamesOf, ...(long ? { periodWeeks: long.weeks } : {}), opponents: typicalAnyOpponents(pool as never, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 150, seed, ...(daily ? { daily: opponentDays(daily), chances: { dd: codes.includes("DD"), td: codes.includes("TD") } } : {}), ...(rosters ?? real ? { rosters: (rosters ?? real) as never } : {}) }), ...(daily ? { daily } : {}) };
  };
  const rw = realWeeks(input, snapshot, estimated, mk);
  const mkYou = rw ? rw.you : mk;
  const weeks = scheduled.length > 0 ? scheduled.map((x) => mkYou(x.start, x.games, x)) : [mkYou(null, null)];
  const gamesSource = scheduled.length > 0 ? "schedule" : "assumed";
  for (const x of scheduled) if (x.tbd_slots) assumptions.push(`WARNING: ${x.tbd_slots} game slot(s) in the ${x.weeks !== 1 ? `matchup period ${x.start} to ${x.end}` : `week of ${x.start}`} are still "TBD" in the NBA schedule, so some teams' game counts may be too low.${x.weeks !== 1 ? " They are counted for nobody: no player gets a game for them." : ""}`);
  assumptions.push(
    gamesSource === "schedule"
      ? `Averaged over ${weeks.length} week(s) starting ${weeks[0]!.start}, counting each player's real games from the NBA schedule.`
      : `No schedule in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games.`,
    `Each score is a weekly win chance (more categories won than lost) ${rw ? "against real teams (below)" : opponentsText(real?.length, `${weeks[0]!.opponents.length} teams from simulated ${teams}-team drafts on this league's categories, positions ignored for them`)}, ${simWeeks} simulated weeks with a fixed seed. ` +
      `A move is scored by re-running the same weeks with the roster changed. Injuries, rest days and lineup moves during the week are not modelled (except an injury status read from the league page). An empty lineup spot is filled by a replacement-level player.` +
      (slotList ? ` Your lineup uses the league's slots (${slotList.join(" ")}); each week the best-fitting lineup is used.` : ""),
  );
  periodsNote(assumptions, scheduled);
  if (useDaily) dailyWording(assumptions, slots, slotList);
  const each = formatOf(input.league).each;
  const env: MoveEnv = { slots, ...(slotList ? { slotList } : {}), weeks, simWeeks, seed, replacement, engine, ...(useDaily ? { rosterSpots: roster_spots } : {}), ...(each ? { eachCategory: each } : {}) };
  const season = seasonSetup(input, snapshot, env, mkYou, assumptions);
  horizonWording(assumptions, season);
  const realSt = rw ? realSetup(input, snapshot, rw, mk, env, season, scheduled) : undefined;
  // The daily line's "Typical opponents are fielded the same way" is about simulated teams: here they are the real ones.
  // Issue #213: with the leaguemates' rosters read for moves, the opponents are real too.
  if (rw || real) for (let i = 0; i < assumptions.length; i++) assumptions[i] = assumptions[i]!.replace("Typical opponents are fielded the same way (positions ignored for them).", "The opponents' rosters are fielded the same way (positions ignored for them).");
  if (rw) assumptions.push(realOpponentsNote(rw, season ? season.weeksUsed : weeks.map((x) => x.start ?? "")));
  return { env, openSpot, waiverSpot, ...(season ? { season } : {}), ...(realSt ? { real: realSt } : {}), ...(real && !rw ? { leaguemates: real.length } : {}), estimated, weeksUsed: weeks.map((x) => x.start ?? "assumed"), gamesSource, scheduleIncomplete: scheduled.some((x) => (x.tbd_slots ?? 0) > 0), assumptions, ...(scheduled[0] && scheduled[0].weeks !== 1 ? { firstPeriod: { start: scheduled[0].start, end: scheduled[0].end } } : {}) };
}

const ZERO_BASE = (): BaseTotals => ({
  minutes: 0, fgm: 0, fga: 0, ftm: 0, fta: 0, fg3m: 0, fg3a: 0, oreb: 0, dreb: 0, ast: 0, stl: 0, blk: 0, turnovers: 0, pf: 0, dd: 0, td: 0,
});

function runAnyMatchup(
  input: AnalyzeInput, snapshot: Snapshot, codes: string[], estimated: Map<number, Entry>, pool: Entry[], engine: ScoreEngine,
  wk0: { games: Record<string, number>; tbd_slots?: number } | undefined, thisMonday: string, weights?: Weights,
  /** Issue #58: the rest-of-season move environment for drop costs, on a snapshot seen from the day after this matchup. */
  rosSetup?: (snap: Snapshot) => MoveSetup,
  gtdOff = false,
): AnyMatchupOutput {
  const m = input.matchup!;
  const { teams, roster_spots } = input.league;
  const { slots, slotList } = lineupSetting(input, m.lineup_slots, "matchup.lineup_slots");
  const lineupSlots: Slots = slotList ?? slots;
  const assumptions: string[] = [formNote(input.basis_horizon ?? "pickup", splitsFor(snapshot.recent, seasonLabel(startYear(input.reference ?? snapshot.reference_season) + 1)))];
  type SoFar = { you: AnyBanked & { points?: number; fg_pct?: number; ft_pct?: number }; opponent: AnyBanked & { points?: number; fg_pct?: number; ft_pct?: number }; games_left?: Record<string, number>; remaining_share?: number };
  const sfIn = m.so_far as unknown as SoFar | undefined;
  const need = weights ? [] : neededStats(codes);
  const needShots = { fg: need.includes("fgm") || need.includes("fga"), ft: need.includes("ftm") || need.includes("fta") };
  // The matchup period (issue #43): an ordinary week, or two NBA weeks merged by the host.
  const mp = matchupPeriod(input, snapshot, m.week_start ?? thisMonday, (m.week_start ?? thisMonday) === thisMonday ? wk0 : undefined);
  if (sfIn) {
    if (!m.opponent || m.opponent.length === 0) throw new Error("matchup.so_far needs a real matchup.opponent");
    if (sfIn.games_left) {
      for (const [t, n] of Object.entries(sfIn.games_left)) if (!(Number.isInteger(n) && n >= 0 && n <= mp.maxLeft)) throw new Error(`matchup.so_far.games_left: ${t} must be a whole number of games from 0 to ${mp.maxLeft}`);
    } else if (!(sfIn.remaining_share! >= 0 && sfIn.remaining_share! <= 1)) throw new Error("matchup.so_far needs games_left, or remaining_share between 0 and 1");
    if (weights) for (const side of [sfIn.you, sfIn.opponent]) if (!(typeof side?.points === "number")) throw new Error("matchup.so_far: points must be a number for both sides (this is a points league)");
    for (const side of [sfIn.you, sfIn.opponent])
      for (const k of ["fgm", "fga", "ftm", "fta"] as const) if (side?.[k] !== undefined && !(typeof side[k] === "number" && side[k]! >= 0)) throw new Error(`matchup.so_far: ${k} must be a number of 0 or more`);
  }
  // The live score: exact (counts), estimated (only FG% / FT%) or fresh-week (not usable: the whole week is simulated from 0-0).
  // Issue #63: what the host shows is taken as given (`reb` as a total, `pts` as a check); a missing stat counts from 0 and is
  // named, an unknown key is named. The live score is dropped only when a side gives nothing usable.
  const prep = sfIn ? prepareSoFar(sfIn.you as SoFarSide, sfIn.opponent as SoFarSide, need, codes) : undefined;
  const soFarNotes = prep?.notes ?? [];
  const sfReady: SoFar | undefined = sfIn && prep && !prep.unusable ? { ...sfIn, you: prep.you as SoFar["you"], opponent: prep.opponent as SoFar["opponent"] } : undefined;
  const shotsKnown = { fg: needShots.fg && !prep?.shotsMissing.includes("fg"), ft: needShots.ft && !prep?.shotsMissing.includes("ft") };
  // Issue #89: a period that starts after as_of has no live score: "not_started", not "fresh-week".
  const notStarted = mp.period.start > asOfOf(input, snapshot);
  const liveScore: LiveScore = sfReady ? (prep!.shotsMissing.length ? "estimated" : liveScoreOf([sfReady.you, sfReady.opponent], shotsKnown)) : notStarted ? "not_started" : "fresh-week";
  const sf = sfReady;
  if (sfIn && !sf && !notStarted) assumptions.push(FRESH_WEEK_NOTE);
  for (const n of soFarNotes) assumptions.push(`WARNING: ${n}`);
  const weekStart = mp.weekStart;
  const week = mp.week;
  const pw = mp.long ? { periodWeeks: mp.period.weeks } : {};
  const gamesFor = (team?: string): number => (week && team ? (week.games[team] ?? 0) : DEFAULT_WEEK_GAMES * mp.period.weeks);
  const tbd = mp.tbd;
  // The TBD games are said first (issue #43).
  if (mp.tbdNote) assumptions.unshift(mp.tbdNote);
  else if (tbd > 0) assumptions.push(`WARNING: ${tbd} game slot(s) in the week of ${weekStart} are still "TBD" in the NBA schedule, so some teams' game counts may be too low. Treat these numbers as rougher.`);
  const span = mp.long ? `the matchup period ${mp.period.start} to ${mp.period.end} (${mp.period.days} days)` : `the week of ${weekStart}`;
  assumptions.push(week
    ? `Games per player come from the NBA schedule for ${span}. Injuries and rest days are not modelled.`
    : mp.long ? `No schedule for ${span} in the data, so every player gets an average of ${DEFAULT_WEEK_GAMES} games a week.` : `No schedule for the week of ${weekStart} in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games.`);
  const leftFor = (team?: string) => (sf?.games_left && team ? (sf.games_left[team] ?? 0) : 0);
  const ctx = {
    snapshot, estimated, gamesFor, weekStart: week ? weekStart : null, ...(mp.long ? { weekEnd: mp.period.end } : {}), asOf: asOfOf(input, snapshot), ramp: input.ramp,
    scenarios: m.scenarios ?? [], slots: lineupSlots, daily: input.league.lineup_lock === "daily", ...(sf?.games_left ? { leftFor } : {}), assumptions,
    ...(input.il_returns ? { ilReturns: input.league.roster_spots, weekOf: weekStart } : {}),
  };
  type Res = ReturnType<typeof resolveSide>;
  const toAny = (r: Res, games: (x: Res["chosen"][number]) => number): AnyPlayer[] => r.chosen.map((x) => ({ base: x.entry.base!, games: games(x), value: x.entry.value, positions: x.positions }));
  const sideOf = (list: PlayerRef[], label: string, side: "you" | "opponent", lineup?: string[]) => {
    const res = resolveSide(list, label, side, { ...ctx, ...(lineup ? { lineup } : {}) });
    const players = toAny(res, (x) => countedGames(x));
    const totals = anyTotals(players, res.slots);
    let remaining = totals, share = 1;
    if (sf) {
      if (!sf.games_left) { remaining = scaledAny(totals, sf.remaining_share!); share = sf.remaining_share!; }
      else {
        remaining = anyTotals(toAny(res, (x) => countedLeft(x)), res.slots);
        const full = res.chosen.reduce((s, x) => s + countedGames(x), 0), rest = res.chosen.reduce((s, x) => s + countedLeft(x), 0);
        share = full > 0 ? Math.min(1, rest / full) : 1;
      }
    }
    let banked: Record<string, number> | undefined;
    if (sf) {
      const given = side === "you" ? sf.you : sf.opponent;
      const playedGames = sf.games_left ? (x: Res["chosen"][number]) => Math.max(0, countedGames(x) - countedLeft(x)) : (x: Res["chosen"][number]) => countedGames(x) * (1 - sf.remaining_share!);
      const played = anyTotals(toAny(res, playedGames), res.slots).t;
      const { fg_pct: _a, ft_pct: _b, ...rest } = given;
      banked = { ...rest, ...bankedShooting(given, { fga: played.fga, fta: played.fta }) } as Record<string, number>;
    }
    return { totals, remaining, share, names: res.names, rows: res.playerRows, res, banked };
  };

  const me = sideOf(input.roster, "your", "you", m.lineup);
  let opponents: AnyTotals[];
  let names = me.names;
  let opp: ReturnType<typeof sideOf> | undefined;
  if (m.opponent && m.opponent.length > 0) {
    const o = (opp = sideOf(m.opponent, "opponent", "opponent"));
    opponents = [o.totals];
    names = [...me.names, ...o.names.map((n) => ({ ...n, input: `${n.input} (opponent)` }))];
  } else {
    // Issue #90: in a daily-lock league your side is fielded day by day (#87), so the typical opponents are too, as in waivers and trades.
    const days = typicalOpponentDays(input, snapshot, week ? weekStart : null, gamesFor, mp.period.days);
    opponents = typicalAnyOpponents(pool as never, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 300, seed: input.seed ?? 1, ...(days ? { daily: days, chances: { dd: codes.includes("DD"), td: codes.includes("TD") } } : {}) });
    assumptions.push(`Typical opponents: ${opponents.length} teams from 300 simulated ${teams}-team drafts on this league's categories, each playing its best ${slots} players${days ? " each day among those with a game" : ""}. Positions are ignored for them${slotList ? "; your team uses the league's real slots" : ""}.`);
  }
  const weeks = m.weeks ?? DEFAULT_WEEKS;
  const bank = (b: AnyBanked): BaseTotals => ({ ...ZERO_BASE(), ...Object.fromEntries(Object.entries(b).filter(([, v]) => typeof v === "number")) });
  const each = weights ? undefined : formatOf(input.league).each;
  const simOpts = { weeks, seed: input.seed ?? 1, slots, ...pw, ...(each ? { eachCategory: each } : {}) };
  /** One simulation of your side given its totals, what is left to play and the share of the week left. */
  // `od`: the real opponent fielded day by day (daily section, #41); without it his weekly totals are used.
  const simulate = (totals: AnyTotals, remaining: AnyTotals, share: number, n = weeks, od?: { remaining: AnyTotals; share: number }) => {
    const o = { ...simOpts, weeks: n };
    const opps = od && !sf ? [od.remaining] : opponents;
    const oRem = od ? od.remaining : opp?.remaining, oShare = od ? od.share : opp?.share;
    if (weights) {
      const pp: { me: PointsSide; opponent: PointsSide } | undefined = sf && opp
        ? { me: { banked: sf.you.points!, remaining, share }, opponent: { banked: sf.opponent.points!, remaining: oRem!, share: oShare! } } : undefined;
      const pr = simulatePoints(totals, opps, weights, { ...o, ...(pp ? { progress: pp } : {}) });
      return { weekWin: pr.weekWin, weekTie: pr.weekTie, weekLoss: pr.weekLoss, categories: {} as Record<string, number>, distribution: [] as number[], pr };
    }
    const progress: { me: AnySide; opponent: AnySide } | undefined = sf && opp
      ? { me: { banked: bank(me.banked!), remaining, share }, opponent: { banked: bank(opp.banked!), remaining: oRem!, share: oShare! } }
      : undefined;
    return { ...simulateAny(totals, opps, codes, { ...o, ...(progress ? { progress } : {}) }), pr: undefined };
  };
  const r = simulate(me.totals, me.remaining, me.share);
  const pr = r.pr;
  let recommended: AnyMatchupOutput["recommended_lineup"];
  if (me.res.recommended) {
    const alt = resolveSide(input.roster, "your", "you", { ...ctx, assumptions: [] });
    const altTotals = anyTotals(toAny(alt, (x) => countedGames(x)), alt.slots);
    let altRemaining = altTotals, altShare = 1;
    if (sf) {
      if (!sf.games_left) { altRemaining = scaledAny(altTotals, sf.remaining_share!); altShare = sf.remaining_share!; }
      else {
        altRemaining = anyTotals(toAny(alt, (x) => countedLeft(x)), alt.slots);
        const full = alt.chosen.reduce((s, x) => s + countedGames(x), 0), rest = alt.chosen.reduce((s, x) => s + countedLeft(x), 0);
        altShare = full > 0 ? Math.min(1, rest / full) : 1;
      }
    }
    const ra = simulate(altTotals, altRemaining, altShare);
    recommended = { players: alt.chosen.map((x) => ({ name: x.entry.name, ...(alt.slotOf.has(x) ? { slot: alt.slotOf.get(x) } : {}) })), week_win_pct: Math.round(ra.weekWin * 100), ...("each" in ra && ra.each ? { expected_categories_won: r2(ra.each.score) } : {}) };
    assumptions.push(`Your lineup is not the best fit for the slots by this model. The recommendation is shown with its ${each ? "expected categories won" : "win chance"}; the numbers above use the lineup you gave.`);
  }
  if (sf)
    assumptions.push(sf.games_left
      ? `The ${mp.long ? "matchup period" : "week"} is under way: stats already banked are kept, and the games still to play (your lineup has ${Math.round(me.share * 100)}% of its ${mp.long ? "period" : "week"} left, theirs ${Math.round(opp!.share * 100)}%) are simulated from each player's own team games left. Games in progress or already counted by the league site must not be in the games left.`
      : `The week is under way: stats already banked are kept, and the remaining ${Math.round(sf.remaining_share! * 100)}% of each team's games are simulated. Every player is assumed to have that same share of his week left, which is rough when a team's games are lopsided.`);
  if (liveScore === "estimated" && sf && liveScoreOf([sf.you, sf.opponent], shotsKnown) === "estimated") {
    const madeCount = neededStats(codes.filter((c) => c !== "FG%" && c !== "FT%")).some((k) => k === "fgm" || k === "ftm");
    assumptions.push(`LIVE SCORE ESTIMATED: ${ATTEMPTS_ESTIMATE_NOTE}${madeCount ? " Points and made-shot categories in this league are counted from those estimated made shots, so they are rougher than the other banked stats." : ""}`);
  }
  const outQ = outQuestion(me.res, opp?.res);
  const availabilityApplied = [...me.res.rows, ...(opp?.res.rows ?? [])].some((x) => x.lost > 0 || x.av);
  if (availabilityApplied)
    assumptions.push("Some players' games were changed by an injury status read from the league page or by a scenario you gave. Scenarios and a return day are your assumptions, not measured facts; a ramp-up after a return (default 80% output for 3 games) is also an assumption.");
  // Decided / in play / swing (issues #47, #54): category leagues with a real opponent. Same simulated weeks as `categories`.
  let categoryStatus: AnyMatchupOutput["category_status"];
  // Issue #222: a live waiver re-run (moves_only) reads only the streaming moves, so the category status is skipped.
  if (opp && !weights && !m.daily?.stream?.moves_only && !m.daily?.stream?.plan_only) {
    const prog = (x: typeof me): AnyStatusSide => (sf ? { banked: bank(x.banked!), remaining: x.remaining, share: x.share } : { banked: ZERO_BASE(), remaining: x.totals, share: 1 });
    const avail = resolveAvailability(input.availability, snapshot.players);
    const faLeft = (team?: string) => (sf?.games_left ? leftFor(team) : sf ? gamesFor(team) * sf.remaining_share! : gamesFor(team));
    const adds = input.league.lineup_lock === "weekly" ? 0 : Math.min(m.daily?.stream?.adds_left ?? DEFAULT_TEST_ADDS, DEFAULT_TEST_ADDS);
    const free = adds > 0 ? testPool(estimated, { teams, roster_spots }, [...me.res.rows, ...opp.res.rows].map((x) => x.entry.id), avail, snapshot, m.daily?.stream?.candidates) : [];
    // A stat the data has for no free agent cannot be tested: it stays in play.
    const has = (k: BaseKey) => !OPTIONAL_FIELD[k] || free.some((e) => (e.averages as unknown as Record<string, number | undefined>)[OPTIONAL_FIELD[k]!] !== undefined);
    const untested = new Set(free.length ? codes.filter((c) => !neededStats([c]).every(has)) : []);
    const pool = free.map((e) => anyTotals([{ base: e.base!, games: faLeft(e.team), value: e.value }], 1));
    const scale = luckScale(slots) * (mp.long ? periodLuck(mp.period.weeks) : 1);
    const sharePlayed = sf ? Math.max(0, Math.min(1 - me.share, 1 - opp.share)) : 0;
    categoryStatus = {
      share_played: Math.round(sharePlayed * 100) / 100, adds_tested: adds,
      categories: classifyWith({
        categories: codes, chance: r.categories, me: prog(me), opponent: prog(opp), pool, adds, sharePlayed, scale,
        simulate: (a, b) => simulateAny(a.remaining, [b.remaining], codes, { ...simOpts, progress: { me: a, opponent: b } }).categories,
      }, anyStatusOps(untested)),
    };
  }
  let daily: AnyMatchupOutput["daily"];
  if (m.daily) {
    if (m.daily.from && m.daily.from > weekStart && !sf) throw new Error("matchup.daily.from is later than the week's start: give matchup.so_far with the stats already banked");
    const zero = (): AnyTotals => ({ t: ZERO_BASE(), ddGames: [], tdGames: [] });
    const engine: DailyEngine<AnyTotals> = {
      empty: zero,
      plus: (x, y) => { const o = zero(); for (const k of Object.keys(o.t) as BaseKey[]) o.t[k] = x.t[k] + y.t[k]; o.ddGames = [...x.ddGames, ...y.ddGames]; o.tdGames = [...x.tdGames, ...y.tdGames]; return o; },
      dayTotals: (ps) => anyTotals(ps.map((p) => ({ base: p.entry.base!, games: p.weight, value: p.entry.value, positions: p.positions })), lineupSlots),
      outcome: (remaining, share, n, od) => {
        const s = simulate(sf ? me.totals : remaining, remaining, share, n, od);
        return { win: s.weekWin, ...(s.pr ? { expected: { you: s.pr.expectedMe, opponent: s.pr.expectedOpponent } } : { distribution: s.distribution, categories: s.categories, ...("categoryTies" in s ? { ties: s.categoryTies } : {}), ...("each" in s && s.each ? { each: s.each } : {}) }) };
      },
    };
    const guard = m.daily.stream && rosSetup ? () => {
      const st = rosSetup(afterMatchup(snapshot, mp.period.end));
      return dropGuard(st.env, resolveList(input.roster, snapshot, st.estimated, []), st.estimated, weeksAfter(snapshot, mp.period.end, input.league.season_end));
    } : undefined;
    daily = runDaily(input, snapshot, m, {
      ...(categoryStatus ? { categoryStatus: categoryStatus.categories } : {}),
      me: me.res, weekStart, ...(mp.long ? { weekEnd: mp.period.end } : {}), lineupSlots, weeks, engine, estimated, gamesFor, asOf: ctx.asOf, hasBanked: Boolean(sf), assumptions, ...(opp ? { opp: opp.res } : {}), weeklyWin: r.weekWin,
      ...(sf?.games_left ? { gamesLeft: leftFor } : {}), ...(sf ? { live: { you: sf.you, opponent: sf.opponent } } : {}),
      ...(guard ? { guard } : {}), il: injuredList(input, snapshot),
    });
  }
  if (mp.long) assumptions.push(PERIOD_LUCK_NOTE(mp.period));
  assumptions.push(`Week-to-week luck is measured on 2025-26 weekly results after removing game counts. ${weeks} simulated weeks, fixed seed. The simulation does not model ${availabilityApplied ? "other injuries, " : "injuries, "}lineup moves or streaming during the week${daily ? " except in the daily section" : ""}. ${weights ? "The side with more fantasy points wins; equal points are a tie." : "A week is won with more categories than the opponent; equal counts are a tie."}`);
  const pct = (x: number) => Math.round(x * 100);
  const out: Omit<AnyMatchupOutput, "card"> = {
    week_start: week ? weekStart : null,
    ...(mp.long ? { matchup_period: { start: mp.period.start, end: mp.period.end, days: mp.period.days } } : {}),
    games_source: week ? "schedule" : "assumed",
    schedule_incomplete: tbd > 0,
    opponent: m.opponent && m.opponent.length > 0 ? "roster" : "typical",
    lineup_slots: slots, weeks, so_far_counted: Boolean(sf), live_score: liveScore, ...(soFarNotes.length ? { so_far_notes: soFarNotes } : {}),
    categories_used: codes,
    categories: weights ? {} : Object.fromEntries(codes.map((c) => [c, pct(r.categories[c]!)])),
    ...(pr ? { expected_points: { you: Math.round(pr.expectedMe * 10) / 10, opponent: Math.round(pr.expectedOpponent * 10) / 10, margin: Math.round((pr.expectedMe - pr.expectedOpponent) * 10) / 10 } } : {}),
    week_win_pct: pct(r.weekWin), week_tie_pct: pct(r.weekTie), week_loss_pct: pct(r.weekLoss),
    ...("each" in r && r.each ? { each_category: eachOut(r.each, r.categoryTies, codes), each_category_prob: r.each } : {}),
    distribution_pct: r.distribution.map(pct),
    rosters: { you: me.rows, ...(opp ? { opponent: opp.rows } : {}) },
    lineup_source: m.lineup && m.lineup.length > 0 ? "user" : "recommended",
    ...(recommended ? { recommended_lineup: recommended } : {}),
    availability_applied: availabilityApplied,
    ...(outQ ? { out_players: outQ } : {}),
    ...(daily ? { daily } : {}),
    week_win_prob: r.weekWin, week_tie_prob: r.weekTie,
    ...(categoryStatus ? { category_status: categoryStatus } : {}),
    names, assumptions,
    players_basis: playersBasis([input.roster, m.opponent, m.daily?.stream?.candidates], snapshot, estimated),
  };
  // Issue #76: each GTD player scored as sitting his next game (today with daily lineups). Issue #121: points leagues too.
  const gtd = gtdOff ? [] : gtdChecks({
    roster: input.roster, snapshot, asOf: ctx.asOf, weekStart: week ? weekStart : null, periodEnd: mp.period.end, gamesFor, daily: Boolean(daily), base: out,
    sitting: (name, date) => runAnyMatchup(sitOne(input, name, date), snapshot, codes, estimated, pool, engine, wk0, thisMonday, weights, undefined, true),
  });
  if (gtd.length) { out.gtd = gtd; if (daily) daily.gtd_lines = gtd.flatMap((g) => g.lines); }
  const gtdLines = gtd.flatMap((g) => g.lines);
  // Issue #108: a stat counted from 0 or a key ignored in the live score is said on the cards, not only in the JSON.
  const soFarCard = prep?.cardNotes ?? [];
  const card = buildMatchupCard(out, {
    snapshot, periodEnd: mp.period.end, asOf: ctx.asOf, me: me.res, ...(opp ? { opp: opp.res } : {}), gamesFor,
    points: Boolean(weights), categoryOrder: codes, ...(m.week_label ? { weekLabel: m.week_label } : {}), ...(m.opponent_name ? { opponentName: m.opponent_name } : {}),
    ...(gtdLines.length || soFarCard.length || outQ ? { notes: [...(outQ?.question ? [outQ.question] : []), ...(outQ?.lines ?? []), ...soFarCard, ...gtdLines] } : {}),
  });
  const lineup_card = daily
    ? buildLineupCard(daily, { ...(input.team_name ? { teamName: input.team_name } : {}), ...(m.week_label ? { weekLabel: m.week_label } : {}), asOf: ctx.asOf, slots: lineupSlots, scheduleIncomplete: tbd > 0 })
    : undefined;
  const streaming_card = daily
    ? buildDailyStreamingCard(daily, { ...(input.team_name ? { teamName: input.team_name } : {}), ...(m.week_label ? { weekLabel: m.week_label } : {}), scheduleIncomplete: tbd > 0, ...(categoryStatus ? { status: categoryStatus.categories } : {}), ...(soFarCard.length ? { notes: soFarCard } : {}) })
    : undefined;
  // Issue #109: a card built on the user's what-ifs says so, on every card the matchup returns.
  const whatIf = whatIfLine(me.res, opp?.res);
  if (whatIf) for (const k of [card, lineup_card, streaming_card]) if (k) k.what_if = whatIf;
  return { ...out, card, ...(lineup_card ? { lineup_card } : {}), ...(streaming_card ? { streaming_card } : {}) };
}
