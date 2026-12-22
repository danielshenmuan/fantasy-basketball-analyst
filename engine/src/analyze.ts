import { leagueBaseline } from "./baseline";
import { fantasyValueOf } from "./scoring";
import { analyzeAny, type AnyAnalyzeOutput } from "./analyzeAny";
import { draftHelp, type DraftInput } from "./draft";
import { markStale } from "./stale";
import { analyzeRoto, type RotoInput, type RotoOutput, type RotoStandingInput } from "./analyzeRoto";
import { categoryCode, isStandardNine, parseCategories, parseWeights, untrackedScoring } from "./anycat";
import { assessTeam, type RosterPlayer, type TeamAssessment } from "./assess";
import { blendBaselines, blendWeight, buildBaseline } from "./baseline";
import { categoryZ } from "./fantasyValue";
import { simulateBenchmark, type SimPlayer } from "./simulate";
import { periodOver } from "./periodover";
import { historyOf, resolvePlayer, scheduleWeeks, seasonWeeks, unmatchedName, type Snapshot, type SnapshotPlayer, type SnapshotWeek } from "./snapshot";
import { gtdChecks, type GtdCheck } from "./gtd";
import { buildForecast, tradeOffs, waiverPlanOf, type MatchupForecast, type TradeOffs, type WaiverStreamingPlan } from "./forecast";
import { DROP_MARGIN } from "./dropguard";
import { liveBaseline, liveMoveInput, liveMoveScore, livePlanInput, type LiveWaiver, type ThisMatchup, type ThisMatchupBaseline, type ThisMatchupNone } from "./livewaiver";
import { afterMatchup, costsMoreThanItGains, dropGuard, weeksAfter, DROP_COST_WEEKS, type DropCost, type DropGuard } from "./dropguard";
import { checkPeriods, mergeIntoPeriods, periodAt, periodFrom, periodGames, PERIOD_LUCK_NOTE, PERIOD_TBD_NOTE, type MatchupPeriod, type Period, type PeriodWeek } from "./period";
import { seasonLabel, startYear } from "./history";
import { estimateForm, formNote, lowConfidenceNote, rookieRuleFor, seasonGamesOf, splitsFor, type Horizon, type PlayerBasis } from "./recent";
import { evaluateTrade, rankForcedDrops, rankWaiverMoves, scoreRoster, searchTrades, type SearchStats, type Entry, type MoveEnv, type Score, type TradeResult, type WeekEnv } from "./moves";
import {
  DEFAULT_WEEKS, DEFAULT_WEEK_GAMES, mondayOf, scaledTotals, simulateWeeks, typicalOpponents, weeklyTotals,
  type DraftablePlayer, type WeeklyPlayer, type WeeklyTotals,
} from "./matchup";
import { CATEGORIES, type Band, type Category, type PlayerSeason, type SeasonAverages } from "./types";
import { parsePositions, parseSlots, type Slots } from "./lineup";
import { espnReturnLine, espnStatusLine, withEspnReturnDates, withEspnStatuses } from "./espn-return";
import { addDays, availabilityFromHost, DEFAULT_RAMP, gamesWithAvailability, nextMonday, OUT_A_MONTH_DAYS, outForSeason, outNoDate, shortDate } from "./availability";
import { buildLineupCard } from "./card-lineup";
import { buildRotoStandingsCard } from "./card-standings";
import { buildDailyStreamingCard, buildWaiverStreamingCard } from "./card-streaming";
import { looker, tradeMarket, vetoNote, type Market, type TradeReview, type VetoNote } from "./veto";
import { applyLeagueRank, buildMatchupCard, buildTeamCheckCard, buildTradeCard, whatIfLine, type TradeCardContext } from "./card";
import { teamPuntLine, teamPuntView } from "./teampunt";
import { leagueRank } from "./leaguerank";
import { buildWaiverCard } from "./card-waiver";
import { DAILY_FALLBACK_NOTE, DAILY_MOVES_NOTE, moveDays, opponentDays, runDaily, typicalOpponentDays, type DailyEngine, type DailyOutput, type IlInfo } from "./daily";
import { buildOutlookCard } from "./card-outlook";
import { normalizeMoves } from "./refs";
import { ilEligible, ilFullNote, placeReceived } from "./ilroom";
import { runOutlook, type OutlookInput, type OutlookOutput, type WeekWin } from "./outlook";
import { countedGames, countedLeft, outQuestion, resolveSide, type OutQuestion, type SideResult } from "./sideutil";
import { ATTEMPTS_ESTIMATE_NOTE, FRESH_WEEK_NOTE, bankedShooting, liveScoreOf, liveScoreRead, type LiveScore } from "./banked";
import { classifyCategories, DEFAULT_TEST_ADDS, type CategoryStatus } from "./catstatus";
import { blendPoolNote, doubtfulSkipNote, questionableRisk, taggedDoubtful, taggedQuestionable, withoutDoubtful } from "./pool";
import { buildPool, poolFreeAgents, streamingSpot, STREAM_SPOT, parseTargets, resolveAvailability, scaleEntry, DOUBTFUL_SHARE, POOL_CAP, SCREENED_POOL_CAP, type CandidateList, type PoolCandidate, type PoolInfo, type ResolvedAvailability, type UserAvailability } from "./pool";
import { luckScale, type EachCategory } from "./matchup";
import { categoryScores, eachOut, eachWording, formatOf, r2, type EachCategoryOut, type ScoringFormat } from "./eachcat";
import { periodLuck } from "./period";

/** A player as the user or the host lists him. */
export interface PlayerRef {
  name: string;
  status?: "IL" | "active";
  /** Positions the league host shows for him ("PG,SG" or ["PG","SG"]). Used when the league has lineup slots. */
  positions?: string | string[];
  /** The host's injury tag for him ("OUT", "GTD", "DTD", ...), read from the league page when the model runs. */
  injury?: string;
  /**
   * Day he is expected back (YYYY-MM-DD): the host's estimated return, or one the user gives from the news. For a player tagged
   * OUT without it, trades and the outlook are scored both ways: back next week and out a month (issue #52).
   */
  return_date?: string;
  /**
   * Issue #164, matchups: the user's answer for a player tagged OUT who is not in an IL slot. true: he plays every game of the
   * period; false: he is out for the whole period. Absent: not asked yet; the matchup returns `out_question` and counts him with
   * the host's tag (his return date, else out this week).
   */
  plays?: boolean;
  /** Trades (issue #50): the host's overall rank for him and his percent rostered (0-100), read with the rosters. Only the veto-risk note uses them. */
  rank?: number;
  pct_rostered?: number;
}
/** Something the user assumes for one player in the matchup: out, or back on a day. The output labels it the user's assumption. */
export interface Scenario {
  name: string;
  /** Whose player he is. Default "you". */
  side?: "you" | "opponent";
  /** First day he misses (default: the first day the model looks at). */
  out_from?: string;
  /** Last day he misses (he plays again the day after). */
  out_until?: string;
  /** Day he plays again. Without out_until or returns he is out for the whole week. */
  returns?: string;
  /** Output in his first games back, e.g. {games: 3, share: 0.8}. Default 80% for 3 games. false: no ramp-up. */
  ramp?: { games: number; share: number } | false;
}

export interface AnalyzeInput {
  /** `categories`: the league's scoring categories as the host names them ("Points", "3-pointers made", "Double-doubles"). Omit for the standard nine. */
  league: { teams: number; roster_spots: number;
    /** Starting lineup slots as the host lists them (["PG","SG","G","SF","PF","F","C","C","UTIL","UTIL"]). Replaces `lineup_slots`; positions are then used. */
    slots?: string[];
    /** "daily": lineups are set every day (Yahoo, most ESPN leagues). "weekly": locked once the week starts. Needed for matchup.daily. */
    lineup_lock?: "daily" | "weekly";
    /**
     * When a free agent added today can play (issue #44): "same_day" (default; Yahoo and ESPN free agents) or "next_day". Used by
     * the daily streaming plan; players on waivers cannot be streamed.
     */
    adds_effective?: "same_day" | "next_day";
    /** Injured-list slots in the league, and the statuses the league lets into one (read from the league settings), e.g. ["OUT"]. */
    il_slots?: number; il_eligible_statuses?: string[];
    /**
     * Issue #83: the last day of the fantasy season (the last playoff day, YYYY-MM-DD). Trade, waiver and outlook horizons stop at
     * it; without it the rest of the season runs to the NBA regular season's end.
     */
    season_end?: string;
    /**
     * Issue #212: the league's first day (YYYY-MM-DD; Yahoo's start_date). Rookies count as last season's average player through
     * fantasy week 2; without it only the fade from that average applies.
     */
    season_start?: string;
    /** Issue #83: the league's playoffs as the league card reads them: the first playoff week (a Monday) and the teams in them. */
    playoffs?: { first_week?: string; teams?: number };
    categories?: string[];
    /**
     * The league's scoring format (issue #51): "h2h_each_category" (every category is its own win, loss or tie in the standings:
     * Yahoo "Head-to-Head - Categories", ESPN H2H_CATEGORY), "h2h_one_win" (the week is one win for whoever takes more categories:
     * Yahoo "Head-to-Head - One Win", ESPN H2H_MOST_CATEGORIES), "points" (with `scoring`) or "roto" (season-long rotisserie, needs
     * `standings`). Absent or "h2h" (older cards) in a category league: one win per week, and the output warns that it was assumed.
     */
    format?: ScoringFormat | "h2h";
    /** Each-category leagues: what a tied category is worth in the standings (0 to 1). Default 0.5 (Yahoo and ESPN: half a win). */
    tie_value?: number;
    /** Roto: every team's name, season totals and roster (see RotoStandingInput). */
    standings?: RotoStandingInput[];
    /** Head-to-head points league: the host's stat names and what each is worth (negative for a penalty). Use instead of `categories`. */ scoring?: Record<string, number>;
    /**
     * Matchup periods longer than a week (issue #43), from the league card: the NBA Cup knockout and All-Star weeks, when the host
     * merges two NBA weeks into one matchup. Weeks not listed are ordinary Monday-to-Sunday weeks.
     */
    matchup_periods?: MatchupPeriod[];
    /** How the league reviews trades, from the settings page (issue #50): the veto-risk note shows only for "league_vote" or "commissioner"; absent, as a general caution. */
    trade_review?: TradeReview };
  roster: PlayerRef[];
  /**
   * ANA-206: true when the caller read each player's status from the league host (a Yahoo-linked call): the host's status then
   * wins and a player with no tag is healthy. Absent: players with no tag take the nightly ESPN status (espn-return.ts).
   */
  host_status?: boolean;
  /** The team's name as the league shows it: a label on the team-check card only (no number depends on it). */
  team_name?: string;
  /** Today (YYYY-MM-DD) for injury windows. Default: the snapshot's date. */
  as_of?: string;
  /**
   * Team check (issue #99): every other team's roster in the league, read from the league pages (team name and players, IL
   * marked). The team check then ranks your whole roster among them (`league_rank`), every team counted the same way.
   */
  league_rosters?: import("./leaguerank").LeagueRosterInput[];
  /**
   * Team check (issue #98): the categories the user has stated they punt (their own choice, or `strategy.punt` on the league
   * card). Adds `punt_view` beside the overall numbers, which do not change. Not for points leagues.
   */
  punt?: string[];
  /** Output in a returning player's first games back. Default 80% for 3 games (an assumption). false: none. */
  ramp?: { games: number; share: number } | false;
  /** Day-by-day NBA schedule to use in place of the snapshot's: date -> team codes playing (see skills/matchup/scripts/season-days.mjs). */
  schedule_days?: Record<string, string[]>;
  /** Season for the league baseline; defaults to the snapshot's. */
  reference?: string;
  /**
   * Internal (issue #45, ADR 0004): the horizon players are valued for. Default: "pickup" for the matchup and waiver tools,
   * "rest_of_season" for trades and the team check. The outlook sets "rest_of_season" for its weekly matchups.
   */
  basis_horizon?: Horizon;
  /** Team games played this season. Default: the most games any player has played this season. */
  team_games?: number;
  /** Internal (issue #61): the outlook's weekly matchups bring a player marked IL back into the active roster from his return date. */
  il_returns?: boolean;
  /** Simulated leagues (default 500). */
  leagues?: number;
  seed?: number;
  /** Ask for the weekly head-to-head simulation too. */
  matchup?: MatchupInput;
  /** Rank free agents by what adding each does to your weekly win chance. */
  waiver?: WaiverInput;
  /** Evaluate a trade, or search one-for-one offers with another roster. */
  trade?: TradeInput;
  /** Roto options (season end, games left, simulations, how many places count as "top"). */
  roto?: RotoInput;
  /** Rest of the season and the playoffs (issue #10). */
  outlook?: import("./outlook").OutlookInput;
  /**
   * What the user says about players' availability (issue #47), applied as said and never asked for: `exclude` (he is not
   * playing) is left out of every pickup list (waiver and streaming candidates, and the free agents the category test uses);
   * `doubtful` is counted at DOUBTFUL_SHARE of his games. The output labels both as the user's word.
   */
  availability?: UserAvailability;
}
interface MoveCommon {
  /** Players who count each week. Default: league.roster_spots. */
  lineup_slots?: number;
  /** Upcoming weeks averaged together, this week first. Default 2 (fewer if the data has fewer). */
  horizon_weeks?: number;
  /** Simulated weeks per score. Default 6000. */
  weeks?: number;
  /**
   * Categories the user has said they punt (their own stated choice, or the league card's stated strategy; never
   * suggested by the analyst). Adds punt fit beside the overall numbers, which do not change (issue #38). Not for points leagues.
   */
  punt?: string[];
}
export interface WaiverInput extends MoveCommon {
  /** Available players to consider (names read from the league's free-agent list, with positions when the league has slots). */
  candidates?: { name: string; positions?: string | string[]; injury?: string; return_date?: string }[]; // a bare name is also accepted (issue #79)
  /**
   * Instead of `candidates` (issue #48): the host's free-agent list read once per sort (each deciding category's stat, last 7 or
   * 15 days where the host has them, and percent rostered as a fallback). Merged by buildPool (pool.ts) into at most 60 candidates.
   */
  candidate_lists?: CandidateList[];
  /** Categories the user named as targets ("I'm going for assists"): the pool leans toward them. Only who is simulated changes. */
  targets?: string[];
  /** Adds still allowed this week. Output adds the best use of them. Omitted: no limit applied. */
  adds_left?: number;
  /** Open injured-list slots right now. Default: league.il_slots minus the roster players marked IL. */
  il_open?: number;
  /** How many moves to return. Default 8. */
  top?: number;
  /**
   * Issue #68, live waiver only: "horizon" (default) ranks the moves by the weeks after this matchup; "this_matchup" by this
   * matchup's number, when the user asks about this matchup only.
   */
  rank_by?: "horizon" | "this_matchup";
  /**
   * Issue #173: measure every candidate on a shorter run first, and only the best this many in full (head-to-head). Faster with
   * a deep pool; the others are listed as not ranked. Default: every candidate in full. With it, the pool built from
   * `candidate_lists` keeps up to SCREENED_POOL_CAP players instead of POOL_CAP (issue #187).
   */
  screen_to?: number;
  /**
   * Issue #222: the calculator's time, in milliseconds, before the optional parts are skipped so the answer arrives before the host
   * stops waiting: the best group of adds and this matchup's number for each move, in that order of what is cut first. The ranked
   * moves are always measured in full. What was skipped is listed in `waiver.partial`. Default: no limit.
   */
  time_budget_ms?: number;
}
export interface TradeInput extends MoveCommon {
  /** Roto: the other team in the trade, by its name in league.standings. */
  partner?: string;
  /** Players you would give / get: each a name or {name, ...} (issue #79). Omit both to search offers. */
  give?: PlayerRef[];
  get?: PlayerRef[];
  /** The other team's roster: needed to search offers and to score their side. */
  other_roster?: PlayerRef[];
  /**
   * Issue #226: every other team's roster in the league, the trade partner's included (`partner: true`). With them the trade is
   * judged against the real teams, not simulated typical opponents: your side against `schedule`'s opponent each week (the
   * average of these teams in a week it leaves out), the other team's side against the average of the teams other than theirs.
   */
  league_rosters?: { team: string; partner?: boolean; roster: PlayerRef[] }[];
  /** Issue #226: your remaining regular-season matchups: the Monday each starts and the opponent's team name as in `league_rosters`. */
  schedule?: { week_start: string; opponent: string }[];
  /**
   * Search offers with `other_roster` that help you without hurting them. Issue #120: with `give` and/or `get`, every offer gives
   * at least one of `give` (sell a named player) and gets at least one of `get`; with a stated `punt`, offers are chosen and ranked
   * by your kept categories.
   */
  search?: boolean;
  /** Issue #120, search: the most players a side may have (1 to 3, default 1: one-for-one). Packages are built from the best few players of each side. */
  max_players?: number;
  /**
   * Issue #39. "season" (default when the data has a day-by-day schedule): headline numbers over the rest of the regular season,
   * with the next `horizon_weeks` beside them as `next_weeks`. "weeks": the next `horizon_weeks` only.
   */
  horizon?: "season" | "weeks";
  top?: number;
  /**
   * Search (issue #60): also list as offers the swaps that bring you a low-confidence player (few games this season, value
   * mostly last season's). Default false: those swaps are listed apart in `near_misses` with the reason.
   */
  include_low_confidence?: boolean;
}
export interface MoveCategoryDelta { [category: string]: number }
export interface WaiverOutput {
  /**
   * Issue #82: more active players than roster spots. `line` leads the answer; `options` are the drops cheapest first (change a
   * week against the roster with room for everyone); `dropped` are the cheapest, and every move is scored without them.
   */
  forced_drop?: { players: number; spots: number; drop: number; activate: string[]; line: string; dropped: string[]; options: { drop: string; delta_points: number; delta_categories?: number }[] };
  weeks_used: string[];
  games_source: "schedule" | "assumed";
  /** Whole percent: weekly win chance as it stands. */
  baseline_week_win_pct: number;
  /** Each-category leagues (issue #51): expected categories won a week as it stands (the moves are ranked by its change). */
  baseline_expected_categories?: number;
  /** Ranked by total gain (`delta_points`; each-category leagues: `delta_categories`), issue #187. Every move here enters the lineup and its add contributes something beyond the drop. */
  moves: ({
    /** `drop` is null when an open roster spot or injured-list slot means nobody has to go. */
    add: string; drop: string | null; week_win_pct: number;
    /** Points of weekly win chance against the roster as it stands. */
    delta_points: number;
    /** Points from dropping that player alone, with nobody added. */
    drop_only_points: number;
    /** delta_points minus drop_only_points: what the added player contributes. */
    add_effect_points: number;
    /** How much history the add's estimate rests on. "low" means few games: treat with care. */
    add_confidence: "high" | "medium" | "low" | "none";
    /** Games of history behind the add's estimate (recency-weighted, capped per season). */
    add_games_basis: number;
    /** Games the added player has in the first period of `weeks_used` (injury window applied). */
    add_games?: number;
    /** What the add is valued on (issue #45): parts used, games in each, projected minutes, confidence and any role change. */
    add_basis?: PlayerBasis;
    /** Not given for points leagues (no categories): see `expected_week_points_delta`. */
    categories_delta_points?: MoveCategoryDelta;
    /** Issue #218: each category's chance to win before → after (whole percent), over the same weeks. */
    categories_pct?: Record<string, [number, number]>;
    /** Points leagues only: change in expected fantasy points for the week against the roster as it stands. */
    expected_week_points_delta?: number;
    /** When you stated a punt: this move's week win chance and change with the punted categories counted as lost, and the change in each category not punted. */
    punt_fit?: { week_win_pct: number; delta_points: number; categories_delta_points: MoveCategoryDelta };
    /** Each-category leagues with a stated punt (issue #98): expected categories won a week over the kept categories, and the change. */
    each_punt_fit?: { kept: number; expected_categories: number; delta_categories: number };
    /** Issue #68: this matchup on the live model, the streaming plan's number for the same move (live score, real opponent, games from as_of). */
    this_matchup?: ThisMatchup;
    /**
     * Issue #222: a live waiver move with no `this_matchup`, and why: "no_game_left" (his team has no game left this matchup that
     * an add made now can play), "time_limit" (not worked out in the time allowed) or "not_scored". The move's other numbers still
     * cover the weeks after this matchup only; they are never this matchup's.
     */
    this_matchup_none?: ThisMatchupNone;
    /** Issue #215: the added player is listed Questionable (or a game-time decision): the risk, in one line. */
    risk?: string;
    /**
     * ANA-273: live moves ranked by this matchup: `drop` is this matchup's best drop (`this_matchup.drop`); when that differs from
     * the drop the horizon numbers use, that one is kept here.
     */
    horizon_drop?: string | null;
    /** ANA-273: the categories this move helps and hurts this matchup, and which of the helped ones are streaming targets. */
    trade_offs?: TradeOffs;
  } & Partial<EachMoveFields>)[];
  /** ANA-273, live waiver in category leagues: each category forecast this matchup, its streaming priority, and the targets. */
  forecast?: MatchupForecast;
  /** ANA-273, live waiver: the first move and the follow-ups over the live moves, each step re-forecast, within the adds left. */
  streaming_plan?: WaiverStreamingPlan;
  /** When you stated a punt: the categories, and the week win chance as it stands with them counted as lost every week. Moves are still ranked on the overall numbers. */
  punt_fit?: { punted: string[]; baseline_week_win_pct: number };
  /** Each-category leagues with a stated punt (issue #98): expected categories won a week as the roster stands, over the kept categories. */
  each_punt_fit?: { punted: string[]; kept: number; baseline_expected_categories: number };
  /**
   * Issue #68: with a live score (`matchup.so_far`) and daily lineups, the live matchup as it stands (the matchup's own daily
   * numbers). Each move's `this_matchup` is measured against it; the move's other numbers cover the weeks after this matchup.
   */
  this_matchup_baseline?: ThisMatchupBaseline;
  /**
   * Candidates not ranked. This is a limit of the model, not a verdict on the player: it counts only the best
   * `lineup_slots` players each week and treats everyone else as sitting all week; it does not model days when starters are off.
   */
  not_ranked: NotRanked[];
  /** Players assumed moved into open injured-list slots (their status is one the league lets into IL), which frees their spots. */
  il_moves: string[];
  /** Open active roster spots after those moves: an add needs no drop while one is open. */
  open_spots: number;
  /** When `adds_left` was given: the best use of those adds, found by re-simulating the combined roster (never a sum of single moves). */
  best_use_of_adds?: { adds_left: number; /** add_games: the add's games in the first period of `weeks_used`, as `moves[].add_games`. */ moves: { add: string; drop: string | null; add_games: number; /** Issue #105: the drop's rest-of-season cost a week (after the horizon), as the streaming plan's. */ drop_cost?: DropCost }[]; /** Issue #105: players the group would have dropped but the season check kept. */ season_cost_blocked?: string[]; week_win_pct: number; delta_points: number; note?: string; punt_fit?: { week_win_pct: number; delta_points: number }; /** Each-category leagues with a stated punt (issue #98). */ each_punt_fit?: { kept: number; expected_categories: number; delta_categories: number }; /** Each-category leagues. */ expected_categories?: number; delta_categories?: number; categories_delta?: MoveCategoryDelta };
  /** Injury statuses read from the league page that changed a player's games, and tags counted as playing. */
  injury_notes: string[];
  /** True when a week in `weeks_used` still has schedule games with a team to be announced. */
  schedule_incomplete: boolean;
  names: NameResult[];
  assumptions: string[];
  /** The numbers the waiver card shows (see card-waiver.ts); `--waiver-card-html <file>` renders it. */
  card?: import("./card-waiver").WaiverCard;
  /** With `adds_left`: the streaming card for the best use of those adds (see card-streaming.ts); `--streaming-card-html <file>` renders it. */
  streaming_card?: import("./card-streaming").StreamingCard;
  /** Every player named in the request (roster and candidates): what he is valued on (issue #45). */
  players_basis?: Record<string, PlayerBasis>;
  /** With `candidate_lists` (issue #48): how the pool was built (sorts read, names read, dropped, simulated). For the JSON only. */
  pool?: PoolInfo;
  /** Issue #215: free agents left out because the league page lists them Doubtful (never suggested). */
  doubtful_skipped?: string[];
  /** Issue #222: optional parts skipped to answer within the time budget, one line each. */
  partial?: string[];
}
/**
 * Each-category leagues (issue #51): a move's numbers in categories. Moves are ranked by `delta_categories` (issue #187); `delta_categories`
 * is the change in expected categories won a week; `categories_delta` is each category's part of it (win chance plus tie value x
 * tie chance), and they add up to `delta_categories`.
 */
export interface EachMoveFields { expected_categories: number; delta_categories: number; drop_only_categories: number; add_effect_categories: number; categories_delta: MoveCategoryDelta }
export interface NotRanked {
  add: string;
  reason: "bench-only" | "no-gain-from-add" | "drop-helps" | "below-top" | "breaks-slot";
  /** Always "not counted by this model": never "no lineup effect" or "worth nothing". */
  label: "not counted by this model";
  /** Where he would rank by weekly production among your roster with him added (1 = best). Absent for below-top. */
  rank_if_added?: number;
  roster_size_with_add?: number;
  lineup_slots: number;
  /** no-gain-from-add: the player he would replace and that player's rank among your roster (by the same production measure). */
  would_replace?: string;
  would_replace_rank?: number;
  /** breaks-slot: the required slots nobody on your roster could fill after the best-on-paper move. */
  empty_slots?: string[];
  /** Plain-words sentence to relay, including the model limit. */
  explanation: string;
}
export interface TradeSide { before_week_win_pct: number; after_week_win_pct: number; delta_points: number; /** Not given for points leagues (there are no categories): see `expected_week_points_delta`. */ categories_delta_points?: MoveCategoryDelta; /** Issue #218: each category's chance to win before → after, whole percent. */ categories_pct?: Record<string, [number, number]>; /** Points leagues only: change in expected fantasy points for the week. */ expected_week_points_delta?: number; /** Required slots nobody can fill after the trade. Not recommended when this is not empty. */ empty_slots?: string[]; /** Your side only, when you stated a punt: the same numbers with the punted categories counted as lost every week. */ punt_fit?: PuntFit;
  /** Daily-lock leagues: what the roster-size rule does because of the trade. `dropped`: players left off for being past the roster spots (lowest-valued first out); `filled`: open roster spots, each valued as a streaming spot (issue #72). Absent when it does nothing. */
  roster_rule?: { dropped: string[]; filled: number };
  /** Issue #81, daily-lock leagues: injured-list players back during the horizon (`back`), and the players who then sit (`sit`, lowest-valued first; `over` of them). Until each return day the bench and any open spot play. */
  on_return?: { back: string[]; over: number; sit: string[] };
  /** Each-category leagues (issue #51): expected categories won a week before and after, the change (the headline), and each category's part of it. */
  before_expected_categories?: number; after_expected_categories?: number; delta_categories?: number; categories_delta?: MoveCategoryDelta;
  /** Each-category leagues with a stated punt (issue #98): the same over the kept categories only. */
  each_punt_fit?: EachPuntFit }
/**
 * Issue #98, each-category leagues: a stated punt is a decision to stop valuing those categories, so beside the overall change
 * (every category) the same expected categories won counted over the kept categories only. Ranking stays on the overall number.
 */
export interface EachPuntFit { punted: string[]; /** Categories kept (not punted). */ kept: number; before_expected_categories: number; after_expected_categories: number; delta_categories: number }
/** Punt fit (issue #38): the week win chance with the user's stated punt categories counted as lost every week, and the change in each category not punted. */
export interface PuntFit { punted: string[]; before_week_win_pct: number; after_week_win_pct: number; delta_points: number; categories_delta_points: MoveCategoryDelta }
export interface TradeOutput {
  mode: "evaluate" | "search";
  /** What the headline numbers cover (issue #39): the rest of the regular season, or the next `horizon_weeks`. */
  horizon: "rest_of_season" | "next_weeks";
  weeks_used: string[];
  /** Issue #225: first and last day of the rest-of-season headline: from the next week (the week under way is left out) to the end of the regular season (fantasy playoffs left out). */
  horizon_span?: { start: string; end: string };
  /**
   * Issue #226: who the trade is judged against. "schedule": your real opponent each week from your league's schedule;
   * "league_average": the average of the league's other teams; "typical": simulated typical opponents (no league rosters sent).
   */
  opponents: "schedule" | "league_average" | "typical";
  /** With the rest-of-season headline: the same trade over the next `horizon_weeks` only. */
  next_weeks?: { weeks_used: string[]; you?: TradeSide; other_team?: TradeSide };
  games_source: "schedule" | "assumed";
  /** True when a week in `weeks_used` still has schedule games with a team to be announced. */
  schedule_incomplete: boolean;
  injury_notes: string[];
  you?: TradeSide;
  other_team?: TradeSide;
  offers?: { give: string; get: string; you: TradeSide; other_team: TradeSide; /** Rest-of-season headline only: the next weeks' numbers. */ next_weeks?: { you: TradeSide; other_team: TradeSide }; /** Issue #50: how the offer may look to the league. Never changes which offers are listed or their order. */ veto_note?: VetoNote; /** Issue #227: Yahoo ownership of the offer's players and which side the other owner may favour. */ market?: Market;
    /** Issue #52: the offer moves a player tagged OUT with no return date. The same offer scored with him out a month. */ if_out_a_month?: { players: string[]; you: TradeSide; other_team: TradeSide };
    /** Issue #60: the player you get is low confidence: "Name: 1 game this season (13 min): value is mostly last season's". Only with `include_low_confidence`. */
    low_confidence?: string[];
    /** Issue #215: a player you get is listed Questionable (or a game-time decision): the risk, one line each. */
    risk?: string[] }[];
  /** Search (issue #52): how many one-for-one swaps were scored, and why the list is as long as it is. Plain words, to relay. */
  explain?: string;
  /**
   * Search, never mixed into `offers`. Issue #60 (listed first, `reason` "low_confidence"): the best swap for each player with few games this
   * season that helps both sides, at most 3. Issue #52, when fewer offers than asked for: swaps that help you but lower the other team's
   * week win chance by up to `NEAR_MISS_POINTS`.
   */
  near_misses?: { give: string; get: string; you: TradeSide; other_team: TradeSide; next_weeks?: { you: TradeSide; other_team: TradeSide };
    /**
     * Issue #60: "low_confidence": the swap helps both sides but brings you a player with few games this season (`low_confidence`
     * says why), so it is not an offer unless `include_low_confidence` is set. Absent: it lowers the other team's week win chance a little.
     */
    reason?: "low_confidence"; low_confidence?: string[] }[];
  /**
   * Issue #52: players in the trade tagged OUT with no return date. The headline assumes each is back next week (`back_next_week`);
   * `if_out_a_month` (evaluate) or each offer's `if_out_a_month` (search) scores the same trade with them back on `out_a_month`.
   * A return date in the request (the host's or a news estimate, `return_date`) replaces both.
   */
  out_no_date?: { players: string[]; back_next_week: string; out_a_month: string; if_out_a_month?: { you: TradeSide; other_team?: TradeSide; next_weeks?: { you: TradeSide; other_team?: TradeSide } } };
  names: NameResult[];
  /**
   * Evaluate (issue #113): give or get names that matched no single player (misspelled, or could be more than one). The trade is
   * then NOT scored (no `you`, `other_team` or headline): ask which player, with `candidates` (the closest names when not found,
   * every possible player when ambiguous), and rerun.
   */
  unresolved?: UnresolvedTradeName[];
  assumptions: string[];
  /** The numbers the trade card shows (see card.ts); `--trade-card-html <file>` renders it. */
  card?: import("./card").TradeCard;
  /** Evaluate (issue #50): present when the two sides look lopsided by rank and percent rostered. Information only: no number depends on it. */
  veto_note?: VetoNote;
  /**
   * Evaluate (issue #227): each traded player's Yahoo % rostered and rank beside this model's rank, and which side the other
   * owner may favour by ownership. Whether they would accept leans on this, not on this model's numbers; it changes no number.
   */
  market?: Market;
  /** Evaluate (issue #69): players received OUT or IL whose new team's injured-list slots are full: each is counted in an active roster spot. */
  il_full?: { you?: string[]; other_team?: string[] };
  /** Evaluate (issue #60): players you would get whose value rests mostly on last season, each "Name: why". */
  low_confidence?: string[];
  /** Every player named in the request: what he is valued on for the rest of the season (issue #45). */
  players_basis?: Record<string, PlayerBasis>;
}
/** Issue #113: a give or get name in a trade that matched no single player. */
export interface UnresolvedTradeName { input: string; side: "give" | "get"; status: "ambiguous" | "not_found"; candidates: string[] }

/**
 * Issue #113: the give and get names that match no single player. A trade with any of them is not scored: leaving the player out
 * would score a different trade (a misspelled 2-for-1 became "get SGA for nothing").
 */
export function unresolvedTradeNames(t: { give?: PlayerRef[]; get?: PlayerRef[] }, players: SnapshotPlayer[]): UnresolvedTradeName[] {
  const out: UnresolvedTradeName[] = [];
  for (const side of ["give", "get"] as const)
    for (const r of t[side] ?? []) {
      const h = resolvePlayer(r.name, players);
      if (h.status === "matched") continue;
      out.push({ input: r.name, side, status: h.status, candidates: (h.status === "ambiguous" ? h.candidates : h.closest).map((p) => p.name) });
    }
  return out;
}

export interface MatchupInput {
  /** A real opponent's roster. Omitted: typical opponents from simulated drafts. */
  opponent?: PlayerRef[];
  /** Players you start (names). Omitted: the model recommends the best lineup for the slots and uses it. */
  lineup?: string[];
  /** The user's own assumptions: a player out, or back on a given day, for either roster. Labelled as assumptions in the output. */
  scenarios?: Scenario[];
  /** Day-by-day lineups for the days left (issue #5). */
  daily?: import("./daily").DailyInput;
  /** Monday of the week (YYYY-MM-DD). Default: the week of the snapshot's generation date. */
  week_start?: string;
  /** The opponent's team name as the league page shows it: a label on the matchup card only, no number depends on it. */
  opponent_name?: string;
  /** The host's name for the period ("Week 6"): a label on the matchup card only. */
  week_label?: string;
  /**
   * Last day of the matchup period (YYYY-MM-DD), read from the host's matchup header, when it is longer than a week (issue #43:
   * NBA Cup and All-Star periods). Default: `league.matchup_periods`, else the Sunday after `week_start`.
   */
  period_end?: string;
  /** Players who count each week (starters). Default: league.roster_spots. */
  lineup_slots?: number;
  /** Simulated weeks (default 10000). */
  weeks?: number;
  /**
   * The week is already under way: what each side has banked so far, and the share of the week's games still to play (0 to 1).
   * Needs a real `opponent`. Without it the whole week is simulated from 0-0.
   */
  so_far?: {
    you: BankedStats; opponent: BankedStats;
    /** Games each NBA team still plays this week, not yet in the banked stats (team code -> games). Preferred: each player gets his own team's games left. */
    games_left?: Record<string, number>;
    /** Fallback when `games_left` is not given: the share of games left (0 to 1), the same for every player. */
    remaining_share?: number;
  };
}
/** Stats already in the books this week. Made and attempted shots, not percentages. */
export interface BankedStats {
  pts: number; reb: number; ast: number; stl: number; blk: number; fg3m: number; tov: number;
  /** Made and attempted shots, when the host shows them: the live score is then exact. */
  fgm?: number; fga?: number; ftm?: number; fta?: number;
  /** Only FG% / FT% (0 to 1, or 0 to 100), when the host shows no counts (Yahoo): banked attempts are then estimated and the output says so. */
  fg_pct?: number; ft_pct?: number;
}
export interface MatchupOutput {
  week_start: string | null;
  /** Issue #76: your players tagged GTD / DTD / Q with a game to decide (today with daily lineups, else the next game). */
  gtd?: GtdCheck[];
  /** Only when the matchup period is longer than a week (issue #43, NBA Cup and All-Star periods): the whole period modelled. */
  matchup_period?: { start: string; end: string; days: number };
  /** "schedule": games counted from the NBA schedule. "assumed": an average week (3.4 games) for everyone. */
  games_source: "schedule" | "assumed";
  /** True when the schedule for this week still has games with a team to be announced: some game counts may be low. */
  schedule_incomplete: boolean;
  opponent: "typical" | "roster";
  lineup_slots: number;
  weeks: number;
  /** True when the stats already banked this week were counted (`so_far`). */
  so_far_counted: boolean;
  /** Issue #108: what in `so_far` was read under another name, conflicted or not recognised, as plain warnings. */
  so_far_notes?: string[];
  /** How the live score was built: "exact" (made and attempted counts given), "estimated" (only FG% / FT% given: attempts estimated) or "fresh-week" (no usable live score: the whole week is simulated from 0-0); "not_started" (issue #89) when the period starts after as_of and no live score was given. */
  live_score: import("./banked").LiveScore;
  /** Whole percent of simulated weeks you win each category. */
  categories: Record<Category, number>;
  /** Whole percent of simulated weeks you win 5 or more of 9. One-win leagues' headline; not quoted in an each-category league. */
  week_win_pct: number;
  /** Each-category leagues (issue #51): the headline. Expected categories won, the most likely result and each category's tie chance. */
  each_category?: EachCategoryOut;
  /** Each-category leagues: the same result unrounded, every W-L-T result with its chance, for programs (the outlook samples it). */
  each_category_prob?: import("./matchup").EachCategoryResult;
  /** Whole percent of weeks you win exactly k categories, k = 0..9. */
  distribution_pct: number[];
  /** Who is on each roster, with his team's games this week (and left, when the week is under way). */
  rosters: { you: PlayerGames[]; opponent?: PlayerGames[] };
  /** "user": the lineup you gave. "recommended": the best fit for the slots, chosen by the model. */
  lineup_source: "user" | "recommended";
  /** When your lineup is not the best fit for the slots: the model's recommendation and what it would do. */
  recommended_lineup?: { players: { name: string; slot?: string }[]; week_win_pct: number; /** Each-category leagues: expected categories won with it. */ expected_categories_won?: number };
  /** True when a scenario (the user's assumption) or an injury status changed anyone's games. */
  availability_applied: boolean;
  /** Issue #164: non-IL players tagged OUT on either roster, and the one question to ask the user about them. */
  out_players?: OutQuestion;
  /** Day-by-day lineups for the days left (when `matchup.daily` was given). */
  daily?: import("./daily").DailyOutput;
  /** Exact win and tie chance (0 to 1), for programs: the whole-percent fields above are rounded. */
  week_win_prob: number;
  week_tie_prob: number;
  /** The numbers an inline visual shows (see card.ts); `--card-html <file>` renders it. */
  card: import("./card").MatchupCard;
  /** Every player named in the request: what he is valued on (issue #45). */
  players_basis?: Record<string, PlayerBasis>;
  /** Daily-lock leagues (with `matchup.daily`): the daily lineup card, each player on each day left (see card-lineup.ts); `--lineup-card-html <file>` renders it. */
  lineup_card?: import("./card-lineup").LineupCard;
  /** With `matchup.daily.stream`: the streaming card, the engine's best streamer for the week (see card-streaming.ts); `--streaming-card-html <file>` renders it. */
  streaming_card?: import("./card-streaming").StreamingCard;
  /**
   * With a real opponent (issue #47): each category decided, in play or swing (catstatus.ts), from the same simulated weeks as
   * `categories`. `share_played`: the smaller of the two sides' share of the period's lineup games already played (the early
   * period guard uses it). `adds_tested`: the pickups the reachability test gave the side behind.
   */
  category_status?: { share_played: number; adds_tested: number; categories: CategoryStatus[] };
  names: NameResult[];
  assumptions: string[];
  /** Issue #74: `as_of` is after the matchup period: its final (with so_far) or the next period shown. Say `note` first. */
  period_over?: import("./periodover").PeriodOver;
}
export interface PlayerGames {
  name: string;
  team: string | null;
  /** Games his team plays this week (the average week when there is no schedule). */
  games: number;
  /** Games still to play, when `so_far.games_left` was given. */
  games_left?: number;
  /** True when he is in the counted lineup (your own, or the best fit for the slots); false for bench and IL. */
  counted: boolean;
  /** The lineup slot he fills (PG, SG, G, ..., UTIL) when the league has slots. */
  slot?: string;
  status?: "IL";
  /** Games lost to an injury window or a scenario this week (weighted when a ramp-up applies). */
  games_lost?: number;
  /** Where his availability comes from: your assumption, or the status read from the league page. */
  note?: string;
}
/** The benchmark, the counted set and the players left out, for the headline percentiles (issue #34). */
export interface PercentileBasis {
  /** What the team is compared with: simulated drafts of a league the same size, not the user's real league. */
  benchmark: string;
  /** Players summed: every active player, bench included (issue #209). */
  counted_players: number;
  counted: string;
  /** Players on IL: left out of every percentile. */
  excluded_il: string[];
  /** Active players outside the counted lineup (when the engine names them). */
  excluded_bench?: string[];
  /** One plain sentence to say before quoting any percentile. */
  say: string;
  /**
   * Issue #64: daily-lock leagues. Since issue #209 every active player counts in the percentiles, with no daily starter limit:
   * it does not measure one player's value (adding or dropping him). Say it whenever the check is used for that.
   */
  daily_lineups_note?: string;
}
/** Issue #64: the team check in a daily-lock league. */
export const TEAM_CHECK_DAILY_NOTE = "Every active player counts here, bench included, as if each plays all his games; the daily limit on starters is not applied to these percentiles. This check does not measure one player's value; the waiver and trade tools score that with daily lineups.";
export function percentileBasis(o: { teams: number; leagues: number; counted: number; il: string[]; bench?: string[]; week: boolean; daily?: boolean }): PercentileBasis {
  const benchmark = `teams from ${o.leagues} simulated ${o.teams}-team snake drafts (a benchmark of a league the same size, not a rank in your league)`;
  const counted = `all ${o.counted} of your active players, bench included${o.week ? ", with this week's games" : ""}`;
  const left = [
    ...(o.il.length ? [`${o.il.join(", ")} (IL)`] : []),
    ...(o.bench?.length ? [`${o.bench.join(", ")} (bench)`] : []),
  ];
  return {
    benchmark, counted_players: o.counted, counted, excluded_il: o.il, ...(o.bench ? { excluded_bench: o.bench } : {}),
    say: `Each percentile is your team's standing among ${benchmark}. It counts ${counted}${left.length ? `; left out: ${left.join("; ")}` : ""}. The 1st percentile means weaker than almost every simulated team, not last place in your league.`,
    ...(o.daily ? { daily_lineups_note: TEAM_CHECK_DAILY_NOTE } : {}),
  };
}
export interface NameResult {
  input: string;
  status: "matched" | "ambiguous" | "not_found";
  matched?: string;
  /** Ambiguous: every player the name fits. Ask the user which one before showing results; never pick. */
  candidates?: { id: number; name: string; latest_season: string }[];
  /** Not found (issue #70): up to 3 players with the nearest names, for "Did you mean...?". Ask before showing results. */
  closest?: { id: number; name: string; latest_season: string }[];
}

/** Issue #210: with the leaguemates' rosters read, the simulated-draft fields (`categories`, `ranking`, `percentile_basis`) are left out. */
export interface AnalyzeOutput extends Omit<TeamAssessment, "categories"> {
  /** Season strength per category against simulated drafts. Absent when `league_rank.source` is "leaguemates" (issue #210). */
  categories?: TeamAssessment["categories"];
  /** Issue #118: players given ESPN's published return date (Yahoo gives none). Say "ESPN return date" with each. */
  espn_return_dates?: import("./espn-return").EspnReturn[];
  /** ANA-206: players that came with no status (the call did not read the host's) and took ESPN's. */
  espn_statuses?: import("./espn-return").EspnStatus[];
  /** `source` "bundled": the download failed and the copy bundled with the plugin was used (issue #75). */
  snapshot: { generated_at: string; reference_season: string; source?: "bundled" };
  /** Issue #75: the data is more than two days older than `as_of` (or today) during the season. Every card says so. */
  stale_data?: { days_old: number };
  /** How the league baseline was built: last season, blended with the season in progress by games played (D1). */
  baseline: { reference_season: string; current_season: string | null; team_games: number; weight_current: number };
  league: { teams: number; roster_spots: number };
  names: NameResult[];
  /** Players left out because their name was not found or could be more than one player. Mention these first, ahead of any number. */
  warnings: string[];
  /** Plain list for the agent to speak from: strongest to weakest by percentile. Absent with leaguemates (issue #210). */
  ranking?: { category: Category; band: Band; percentile: number }[];
  /** What every percentile here is measured against (issue #34). Say `say` before quoting any percentile. Absent with leaguemates (issue #210). */
  percentile_basis?: PercentileBasis;
  matchup?: MatchupOutput;
  waiver?: WaiverOutput;
  trade?: TradeOutput;
  outlook?: import("./outlook").OutlookOutput;
  /** The numbers the team-check card shows (see card.ts); `--team-card-html <file>` renders it. */
  team_card?: import("./card").TeamCheckCard;
  /** Issue #98: with a stated punt (top-level `punt`), the team counted over the kept categories. */
  punt_view?: import("./teampunt").TeamPuntView;
  /** Issue #99: your whole roster ranked among your leaguemates (or, without their rosters in a daily-lock league, typical teams). */
  league_rank?: import("./leaguerank").LeagueRank;
}

function check(input: AnalyzeInput): void {
  const { teams, roster_spots } = input.league ?? ({} as AnalyzeInput["league"]);
  if (!Number.isInteger(teams) || teams < 4 || teams > 30) throw new Error("league.teams must be a whole number from 4 to 30");
  if (!Number.isInteger(roster_spots) || roster_spots < 5 || roster_spots > 20) throw new Error("league.roster_spots must be a whole number from 5 to 20 (active slots, not IL)");
  if (!Array.isArray(input.roster) || input.roster.length === 0) throw new Error("roster must list at least one player");
  if (input.roster.length > 40) throw new Error("roster has more than 40 players");
  const ss = input.league.season_start;
  if (ss !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(ss)) throw new Error("league.season_start must be a date (YYYY-MM-DD): the league's first day");
}

/**
 * Issue #83: the outlook reads the league card's season end and playoffs. Weeks listed in `outlook.remaining` after
 * `league.season_end` are left out, and `league.playoffs` fills `outlook.playoffs` (first week, teams) where it leaves them out.
 */
function leagueEnd(input: AnalyzeInput): AnalyzeInput {
  const o = input.outlook;
  if (!o) return input;
  const end = seasonEndOf(input), lp = input.league.playoffs;
  const remaining = end && o.remaining ? o.remaining.filter((w) => w.week_start <= end) : o.remaining;
  const playoffs = lp && (lp.first_week || lp.teams) ? { ...(lp.teams ? { teams: lp.teams } : {}), ...(lp.first_week ? { first_week: lp.first_week } : {}), ...o.playoffs } : o.playoffs;
  return { ...input, outlook: { ...o, remaining, ...(playoffs ? { playoffs } : {}) } as typeof o };
}

/** The entry point: the standard nine take the original path, any other category list goes to the any-category engine. */
export function analyzeLeague(inputIn: AnalyzeInput, snapshotIn: Snapshot): AnalyzeOutput | AnyAnalyzeOutput | RotoOutput {
  // ANA-11: a request with `draft` is draft help (no roster needed); its output is DraftHelpOutput.
  if ((inputIn as { draft?: unknown }).draft) return draftHelp(inputIn as unknown as DraftInput, snapshotIn) as never;
  // Issue #79: give / get / add / drop as a name or {name}, everywhere.
  const normalized = leagueEnd(normalizeMoves(inputIn));
  check(normalized);
  // Issue #118: out with no date -> ESPN's published return date when ESPN has one (Yahoo gives none). Said on every output.
  // ANA-206 (Daniel, Dec 19): a call that did not read the host's status takes ESPN's for players that came with none.
  const espnSt = withEspnStatuses(normalized, snapshotIn, asOfOf(normalized, snapshotIn));
  const espn = withEspnReturnDates(espnSt.input, snapshotIn, asOfOf(normalized, snapshotIn));
  const input = espn.input;
  const espnLine = [espnStatusLine(espnSt.used, snapshotIn), espnReturnLine(espn.used, snapshotIn)].filter(Boolean).join(" ") || undefined;
  if (input.league.format === "roto") {
    const r = analyzeRoto(input, snapshotIn);
    if (espnLine) r.assumptions.unshift(espnLine);
    const over = overfull(input);
    if (over) r.warnings.unshift(`WARNING: ${overLine(over)}`);
    r.team_card = buildTeamCheckCard(r, input.team_name);
    if (over) r.team_card.notes = r.team_card.notes.map((n) => n.replace(/^WARNING: /, ""));
    r.standings_card = buildRotoStandingsCard(r);
    if (espnLine) r.team_card.notes.push(espnLine);
    if (input.as_of) markStale(r, snapshotIn, input.as_of);
    return r;
  }
  const snapshot = withScheduleDays(input, snapshotIn);
  const fmt = formatOf(input.league);
  // Issue #74: a matchup period already over gives its final (with so_far) or the next period (without), never an error.
  const po = periodOver(input, snapshot);
  const out = dispatch(po.input, snapshot);
  if (po.over && out.matchup) {
    out.matchup.period_over = po.over;
    out.matchup.card.header.note = po.over.note;
    if (po.over.final) out.matchup.card.final = po.over.final;
    out.matchup.assumptions.unshift(po.over.final
      ? `The matchup period ${po.over.ended.start} to ${po.over.ended.end} is over: the live score given is the final.`
      : `The matchup period ${po.over.ended.start} to ${po.over.ended.end} is over, so ${po.over.showing!.start} to ${po.over.showing!.end} is shown, against typical opponents: the opponent read was the ended period's. Read the new opponent from the league page to compare with them.`);
  }
  if (input.outlook) out.outlook = outlookFor(input, snapshot);
  if (espnLine) {
    out.assumptions.unshift(espnLine);
    if (espn.used.length) out.espn_return_dates = espn.used;
    if (espnSt.used.length) out.espn_statuses = espnSt.used;
    if (out.matchup) {
      out.matchup.assumptions.unshift(espnLine);
      const dates = new Map(espn.used.map((u) => [u.name.toLowerCase(), u.return_date]));
      for (const r of [...out.matchup.rosters.you, ...(out.matchup.rosters.opponent ?? [])]) {
        const d = dates.get(r.name.toLowerCase());
        if (d && !r.note) r.note = `OUT: ESPN return date ${shortDate(d)}`;
      }
      out.matchup.card.notes = [...(out.matchup.card.notes ?? []), espnLine];
      if (out.matchup.lineup_card) out.matchup.lineup_card.notes = [...out.matchup.lineup_card.notes, espnLine];
    }
  }
  if (fmt.note) out.warnings.unshift(`WARNING: ${fmt.note}`);
  // Issue #82: more active players than roster spots: one line first on the team check and the matchup cards.
  const over = overfull(input);
  const overText = over ? overLine(over) : undefined;
  if (overText) {
    out.warnings.unshift(`WARNING: ${overText}`);
    if (out.matchup) {
      out.matchup.card.notes = [overText, ...(out.matchup.card.notes ?? [])];
      if (out.matchup.lineup_card) out.matchup.lineup_card.notes = [overText, ...out.matchup.lineup_card.notes];
    }
  }
  // Issue #98: a stated punt on the team check: the kept categories beside the overall numbers; the card shows the kept rows.
  const teamPunt = parsePunt(input.punt, "custom_categories" in out ? out.categories_used : CATEGORIES, "custom_categories" in out && Boolean(out.points));
  // Issue #99: the team check ranks the whole roster among the leaguemates (every team counted the same way), or in a daily-lock
  // league without their rosters against typical teams fielded day by day. Not inside the outlook's or a move's own runs.
  const teamCheckOnly = !input.waiver && !input.trade && !input.outlook && !input.basis_horizon && !input.matchup?.opponent;
  const pointsOut = "custom_categories" in out && Boolean(out.points);
  if (teamCheckOnly && !pointsOut && (input.league_rosters?.length || input.league.lineup_lock === "daily")) {
    const codes = "custom_categories" in out ? out.categories_used : [...CATEGORIES];
    const slots = lineupSetting(input, input.matchup?.lineup_slots).slots;
    const lr = leagueRank(input, snapshot, codes, slots, fmt.each, { ...(teamPunt ? { punt: teamPunt } : {}) });
    if (lr) out.league_rank = lr;
  }
  if (teamPunt) {
    out.punt_view = teamPuntView(out as never, teamPunt, "custom_categories" in out ? out.categories_used : CATEGORIES);
    if (out.league_rank?.headline.punt) out.punt_view.league = { source: out.league_rank.source, ...out.league_rank.headline.punt };
    out.assumptions.push(`Your stated punt (${teamPunt.join(", ")}): \`punt_view\` counts the team over the ${out.punt_view.kept.length} kept categories only (percentiles, weekly chances, expected categories won, and${"custom_categories" in out ? "" : " the players ranked weakest first"}); the overall numbers count every category. This is your stated strategy, not a finding.`);
  }
  out.team_card = buildTeamCheckCard(out, input.team_name);
  if (out.league_rank) {
    applyLeagueRank(out.team_card, out.league_rank);
    // Issue #117: the league rank counts injured players from the day they are back; say who and when, and fix their notes.
    const lrk = out.league_rank;
    if (lrk.il_note) out.team_card.notes.unshift(lrk.il_note);
    if ("players" in out && Array.isArray(out.players) && (lrk.back_from_il || lrk.out_for_season)) {
      const key = (n: string) => { const h = resolvePlayer(n, snapshot.players); return (h.status === "matched" ? h.player.name : n).toLowerCase(); };
      const back = new Map((lrk.back_from_il ?? []).map((x) => [x.name.toLowerCase(), x]));
      const season = new Set((lrk.out_for_season ?? []).map((x) => x.toLowerCase()));
      for (const p of out.players as { name: string; status: string; note: string }[]) {
        if (p.status !== "IL") continue;
        const b = back.get(key(p.name));
        if (b) p.note = `On IL: not in the percentiles; the league rank counts him from ${shortDate(b.date)} (${b.source === "given" ? "return date given" : "no return date: assumed back next week"}).`;
        else if (season.has(key(p.name))) p.note = "On IL, out for the season: not counted.";
      }
    }
    for (const l of out.league_rank.left_out ?? []) out.team_card.notes.push(`${l.team}: ${l.players.join(", ")} not found, left out.`);
  }
  if (out.punt_view) {
    const kept = new Set(out.punt_view.kept);
    out.team_card.rows = out.team_card.rows.filter((r) => kept.has(r.name));
    out.team_card.notes.push(teamPuntLine(out.punt_view));
  }
  // Issue #210: the leaguemates were read, so the team check compares only with them: the simulated-draft percentiles and the
  // week against typical opponents are left out of the output (the card already shows the leaguemate ranks).
  if (out.league_rank?.source === "leaguemates") leaguematesOnly(out as unknown as Record<string, unknown>);
  // Issue #212: rookies counted as last season's average player, named with the day it ends.
  const rookies = ("players" in out && Array.isArray(out.players) ? out.players as { name: string; basis?: PlayerBasis }[] : []).filter((p) => p.basis?.rookie?.counted_as === "average");
  if (rookies.length) out.team_card.notes.push(`Rookie${rookies.length === 1 ? "" : "s"} counted as last season's average player until ${shortDate(rookies[0]!.basis!.rookie!.until!)}: ${rookies.map((p) => p.name).join(", ")}.`);
  if (espnLine) out.team_card.notes.push(espnLine);
  if (overText) out.team_card.notes = out.team_card.notes.map((n) => (n === `WARNING: ${overText}` ? overText : n));
  // Issue #75: old data, on the output and every card. Without `as_of` the CLI checks against today.
  if (input.as_of) markStale(out, snapshotIn, input.as_of);
  return out;
}

/** Assumptions that describe only the simulated-draft comparison (assess.ts, the punt line), dropped with leaguemates (issue #210). */
const SIMULATED_ONLY = /^(Benchmark: |Bands by percentile|Season-long strength|Daily lineup limits are not modelled|FG% and FT% are ranked by the team's rate|Your stated punt )/;

/**
 * Issue #210: with the leaguemates' rosters read, every comparison is with the real teams in the league (`league_rank`). The
 * simulated-draft fields (`categories`, `ranking`, `percentile_basis`), the weekly simulation against typical opponents
 * (`matchup`) and the punt view's percentiles go; the player notes and the assumptions stop mentioning percentiles.
 */
function leaguematesOnly(out: Record<string, unknown>): void {
  delete out.categories; delete out.ranking; delete out.percentile_basis; delete out.matchup;
  const lr = out.league_rank as import("./leaguerank").LeagueRank;
  const pv = out.punt_view as import("./teampunt").TeamPuntView | undefined;
  if (pv) { delete pv.ranking; delete pv.week; }
  const assumptions = (out.assumptions as string[]).filter((a) => !SIMULATED_ONLY.test(a));
  if (pv) assumptions.push(`Your stated punt (${pv.punted.join(", ")}): \`punt_view.league\` counts the team over the ${pv.kept.length} kept categories only, against your leaguemates; the overall numbers count every category. This is your stated strategy, not a finding.`);
  assumptions.push(lr.say);
  out.assumptions = assumptions;
  for (const p of (out.players as { status: string; note: string }[] | undefined) ?? []) {
    p.note = p.note.replace("On IL: not in the percentiles; the league rank counts him", "On IL: the league rank counts him");
  }
}

/** Rest of season and playoffs: each week's win chance from the weekly simulation, then the season played out (outlook.ts). */
function outlookFor(input: AnalyzeInput, snapshot: Snapshot): OutlookOutput {
  // A two-week matchup period is one matchup (issue #43): a second listed week inside a period already listed is left out.
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const seen = new Set<string>();
  const remaining = (input.outlook!.remaining ?? []).filter((w) => {
    const start = periodAt(w.week_start, periods).start;
    if (seen.has(start)) return false;
    seen.add(start);
    return true;
  });
  // Issue #78: the matchup period under way (as_of inside it, after its first day) is scored from its live score, as the
  // matchup does, when `outlook.so_far` is given; otherwise it is a fresh week, and the card says so.
  const asOf0 = asOfOf(input, snapshot);
  const first = remaining[0], firstP = first ? periodAt(first.week_start, periods) : undefined;
  const current = first && firstP && firstP.start < asOf0 && asOf0 <= firstP.end ? first : undefined;
  const sfIn = input.outlook!.so_far;
  const preAssume: string[] = [];
  if (sfIn) {
    if (!current) preAssume.push(`outlook.so_far not used: the first week in outlook.remaining (${first?.week_start ?? "none"}) is not a matchup period under way on ${asOf0}.`);
    else if (!current.opponent?.length) throw new Error("outlook.so_far needs the current opponent's roster: outlook.remaining[0].opponent");
  }
  const weekWin: WeekWin = (weekStart, roster, opponent, weeks) => {
    const isCurrent = current !== undefined && weekStart === current.week_start && Boolean(opponent?.length);
    const live = isCurrent && sfIn ? sfIn : undefined;
    const o = analyzeLeague({
      ...input, outlook: undefined, waiver: undefined, trade: undefined, leagues: 30, roster, basis_horizon: "rest_of_season", il_returns: true,
      matchup: { week_start: weekStart, weeks, ...(opponent ? { opponent } : {}), ...(live ? { so_far: live } : {}), ...(input.matchup?.lineup_slots ? { lineup_slots: input.matchup.lineup_slots } : {}) },
    }, snapshot) as { matchup: { week_win_prob: number; week_tie_prob?: number; games_source: "schedule" | "assumed"; schedule_incomplete: boolean; each_category_prob?: import("./matchup").EachCategoryResult; live_score: LiveScore } };
    const cur = current !== undefined && weekStart === current.week_start ? { current: live && liveScoreRead(o.matchup.live_score) ? "live" as const : "fresh" as const } : {};
    return { win: o.matchup.week_win_prob, tie: o.matchup.week_tie_prob ?? 0, source: o.matchup.games_source, ...(o.matchup.schedule_incomplete ? { incomplete: true } : {}), ...(o.matchup.each_category_prob ? { each: o.matchup.each_category_prob } : {}), ...cur };
  };
  // Issue #52: a player tagged OUT with no return date is pinned back next week (from today, not from each future week's start,
  // which would keep him out every week). Your own such players are also played out with them out a month, beside it.
  const asOf = asOfOf(input, snapshot), backNext = nextMonday(asOf), backMonth = addDays(asOf, OUT_A_MONTH_DAYS);
  // Issue #61: a player marked IL with no return date is OUT with no return date (unless the host says out for the season).
  const noDate = (r: PlayerRef) => !r.return_date && !outForSeason(r.injury) && (outNoDate(r.injury, r.return_date) || r.status === "IL");
  const pin = (d: string) => (r: PlayerRef): PlayerRef => (noDate(r) ? { ...r, return_date: d } : r);
  const pinned = remaining.map((w) => (w.opponent ? { ...w, opponent: w.opponent.map(pin(backNext)) } : w));
  // Normalised by normalizeMoves (issue #79): add / get as objects, drop / give as names.
  const mv0 = input.outlook!.move as { add?: PlayerRef; drop?: string; give?: string[]; get?: PlayerRef[] } | undefined;
  // Issue #80: a received OUT or IL player goes to your injured list when it has room, as in a trade (placeReceived); when it
  // is full he takes an active roster spot and `move.il_full` names him.
  let ilFullMove: string[] = [];
  const mv = (() => {
    if (!mv0 || (!mv0.add && !mv0.get?.length)) return mv0;
    const recv = [...(mv0.add ? [mv0.add] : []), ...(mv0.get ?? [])];
    const sentNames = new Set([...(mv0.drop ? [mv0.drop] : []), ...(mv0.give ?? [])].map((x) => x.toLowerCase()));
    const sentIL = input.roster.filter((r) => r.status === "IL" && sentNames.has(r.name.toLowerCase())).length;
    const p = placeReceived(recv.map((r) => ({ name: r.name, ref: r, out: Boolean(availabilityFromHost(r.status === "IL" && !r.injury ? "OUT" : r.injury, r.return_date, asOf0, null).av) })), input.roster, sentIL, input.league);
    ilFullMove = p.full;
    const place = (r: PlayerRef, i: number): PlayerRef => {
      if (p.il[i]) return { ...r, status: "IL" };
      if (r.status === "IL") { const { status: _s, ...rest } = r; return rest.injury ? rest : { ...rest, injury: "OUT" }; }
      return r;
    };
    const nAdd = mv0.add ? 1 : 0;
    return { ...mv0, ...(mv0.add ? { add: place(mv0.add, 0) } : {}), ...(mv0.get ? { get: mv0.get.map((g, i) => place(g, nAdd + i)) } : {}) };
  })();
  const withMove = (d: string): OutlookInput["move"] => (mv ? { ...mv, ...(mv.add ? { add: pin(d)(mv.add) } : {}), ...(mv.get ? { get: mv.get.map(pin(d)) } : {}) } : undefined);
  // Issue #77: your own players and the players the move brings in are two scenarios. Yours out a month is `out_no_date`
  // (no move); a received player out a month is `move.if_out_a_month`, with your roster as in the headline.
  const outs = input.roster.filter(noDate).map((r) => r.name);
  const received = [...(mv?.add ? [mv.add] : []), ...(mv?.get ?? [])].filter(noDate).map((r) => r.name);
  const fmtEach = formatOf(input.league).each;
  const each = fmtEach ? { categories: input.league.categories ? parseCategories(input.league.categories).length : CATEGORIES.length, tieValue: fmtEach.tieValue } : undefined;
  const out = runOutlook({ ...input.outlook!, remaining: pinned, ...(mv ? { move: withMove(backNext) } : {}) }, input.roster.map(pin(backNext)), weekWin, input.seed ?? 1, each,
    received.length ? { moveIfOutAMonth: { move: withMove(backMonth)!, players: received, back_next_week: backNext, out_a_month: backMonth } } : undefined);
  if (outs.length) {
    const { move: _m, ...noMove } = input.outlook!;
    const alt = runOutlook({ ...noMove, remaining: pinned }, input.roster.map(pin(backMonth)), weekWin, input.seed ?? 1, each);
    out.out_no_date = {
      players: outs, back_next_week: backNext, out_a_month: backMonth,
      if_out_a_month: {
        expected_final_wins: alt.expected_final_wins, ...(alt.expected_final_record ? { expected_final_record: alt.expected_final_record } : {}),
        ...(alt.playoffs ? { playoffs_make_pct: alt.playoffs.make_pct, title_pct: alt.playoffs.title_pct } : {}),
      },
    };
    out.assumptions.unshift(`${outs.join(", ")} ${outs.length === 1 ? "is" : "are"} tagged OUT with no return date. The numbers above assume ${outs.length === 1 ? "him" : "them"} back next week (${backNext}); \`out_no_date.if_out_a_month\` plays the season out with ${outs.length === 1 ? "him" : "them"} out a month (back ${backMonth}). Both are assumptions; a return date in the request replaces them.`);
  }
  if (ilFullMove.length && out.move) {
    out.move.il_full = ilFullMove;
    out.assumptions.unshift(`${ilFullNote(ilFullMove)} Your injured-list slots are all taken, so with the move ${ilFullMove.length === 1 ? "he is" : "they are"} counted in an active roster spot.`);
  }
  if (received.length)
    out.assumptions.unshift(`${received.join(", ")} (from the move) ${received.length === 1 ? "is" : "are"} tagged OUT with no return date. \`move\` assumes ${received.length === 1 ? "him" : "them"} back next week (${backNext}); \`move.if_out_a_month\` is the same move with ${received.length === 1 ? "him" : "them"} out a month (back ${backMonth}), your own roster as in the headline. Both are assumptions; a return date in the request replaces them.`);
  out.assumptions.unshift(...preAssume);
  if (remaining.length < (input.outlook!.remaining ?? []).length)
    out.assumptions.unshift(`Matchup periods longer than a week count as one matchup: ${(input.outlook!.remaining ?? []).length - remaining.length} listed week(s) inside one were left out.`);
  const format = input.league.scoring ? "points" : `${input.league.categories?.length ?? 9} categories`;
  out.card = buildOutlookCard(out, { ...input.outlook!, remaining }, { ...(input.team_name ? { teamName: input.team_name } : {}), format, periods });
  // Issue #61: who on your injured list is assumed back, and when; who is out for the season.
  const il = input.roster.filter((r) => r.status === "IL");
  const nameOf = (r: PlayerRef) => { const h = resolvePlayer(r.name, snapshot.players); return h.status === "matched" ? h.player.name : r.name; };
  const backIL = il.filter((r) => !(outForSeason(r.injury) && !r.return_date)).map((r) => ({ name: nameOf(r), date: r.return_date ?? backNext, source: r.return_date ? "given" as const : "assumed" as const }));
  const seasonOut = il.filter((r) => outForSeason(r.injury) && !r.return_date).map(nameOf);
  if (backIL.length || seasonOut.length) {
    if (backIL.length) out.back_from_il = backIL;
    if (seasonOut.length) out.out_for_season = seasonOut;
    const list = (src: "given" | "assumed") => backIL.filter((x) => x.source === src).map((x) => `${x.name} ${shortDate(x.date)}`).join(", ");
    const line = [
      ...(backIL.length ? [`Back from IL: ${[list("given") && `${list("given")} (your dates)`, list("assumed") && `${list("assumed")} (no return date: assumed back next week, also scored out a month)`].filter(Boolean).join("; ")}.`] : []),
      ...(seasonOut.length ? [`Out for the season: ${seasonOut.join(", ")}.`] : []),
    ].join(" ");
    out.assumptions.unshift(`${line} From the week a player is back he is in your active roster; when that passes your ${input.league.roster_spots} roster spots, your lowest-valued active player sits out.`);
    out.card.notes.unshift(line);
  }
  return out;
}

function dispatch(input: AnalyzeInput, snapshot: Snapshot): AnalyzeOutput | AnyAnalyzeOutput {
  if (input.league.scoring && input.league.categories) throw new Error("give league.categories or league.scoring, not both");
  if (input.league.scoring) {
    const w = parseWeights(input.league.scoring);
    const out = analyzeAny(input, snapshot, Object.keys(w), w);
    const skipped = untrackedScoring(input.league.scoring);
    if (skipped.length) out.assumptions.push(`NOT SCORED: ${skipped.join(", ")}. We have no data for these rare events (about 0.4% of a typical week's points), so they are left out of every number here.`);
    return out;
  }
  if (input.league.categories) {
    const codes = parseCategories(input.league.categories);
    if (!isStandardNine(codes)) return analyzeAny(input, snapshot, codes);
  }
  return analyze(input, snapshot);
}

export function analyze(input: AnalyzeInput, snapshotIn: Snapshot): AnalyzeOutput {
  check(input);
  const snapshot = withScheduleDays(input, snapshotIn);
  const reference = input.reference ?? snapshot.reference_season;
  const { teams, roster_spots } = input.league;

  // The league baseline (M2 pool, D1 season blend) lives in baseline.ts so the nba_api rankings use the same one (issue #127).
  const lb = leagueBaseline(snapshot, teams * roster_spots, reference, input.team_games);
  const { pool, currentSeason, currentPool, teamGames, weightCurrent: w } = lb;
  let baseline = lb.baseline;
  const blendInfo = { reference_season: reference, current_season: w > 0 ? currentSeason : null, team_games: w > 0 ? teamGames : 0, weight_current: w };
  // ANA-257: the simulated teams are drafted from the same rest-of-season form your own players are valued on (as the
  // any-category path does), not from last season's averages: a team valued on this season's form was being ranked against
  // teams of last season's players.
  const simSeasonGames = seasonGamesOf(snapshot.players, currentSeason);
  const simRecent = splitsFor(snapshot.recent, currentSeason);
  const simForm: { player_id: number; averages: SeasonAverages }[] = [];
  for (const sp of snapshot.players) {
    const e = estimateForm(sp, { reference, current: currentSeason, horizon: "rest_of_season", recent: simRecent, seasonGames: simSeasonGames });
    if (e.averages) simForm.push({ player_id: sp.id, averages: e.averages });
  }
  const sim: SimPlayer[] = simForm.map((p) => {
    const z = categoryZ(p.averages, baseline);
    const a = p.averages;
    return {
      id: p.player_id, z, total: fantasyValueOf(z), // Fantasy Value (issue #127)
      shots: { fgm: a.fgm ?? a.fga * a.fg_pct, fga: a.fga, ftm: a.ftm ?? a.fta * a.ft_pct, fta: a.fta },
    };
  });
  // Issue #209: the simulated teams count every roster spot, the same way the user's whole active roster is counted.
  const benchmark = simulateBenchmark(sim, { teams, rosterSpots: roster_spots }, { leagues: input.leagues ?? 500, seed: input.seed ?? 1, lineupSlots: roster_spots });

  const names: NameResult[] = [];
  const seasonGames = seasonGamesOf(snapshot.players, currentSeason);
  // Issue #212: your rookies count as last season's average player for 2 fantasy weeks, then fade into their own games.
  const rookie = rookieRuleFor(snapshot.players, reference, asOfOf(input, snapshot), input.league.season_start);
  const roster: RosterPlayer[] = input.roster.map((r) => {
    const m = resolvePlayer(r.name, snapshot.players);
    const status = r.status === "IL" ? "IL" : undefined;
    if (m.status === "matched") {
      names.push({ input: r.name, status: "matched", matched: m.player.name });
      const estimate = estimateForm(m.player, { reference, current: currentSeason, horizon: "rest_of_season", recent: splitsFor(snapshot.recent, currentSeason), seasonGames, rookie });
      return { name: m.player.name, status, history: historyOf(m.player), estimate };
    }
    names.push(unmatchedName(r.name, m));
    return { name: r.name, status, history: { player_id: null, name: r.name, seasons: [] } };
  });

  const result = assessTeam(roster, baseline, benchmark, { reference, current: currentPool.length > 0 ? currentSeason : undefined, basisNote: formNote("rest_of_season", splitsFor(snapshot.recent, currentSeason)) });
  if (w > 0) result.assumptions.push(`League baseline: ${Math.round((1 - w) * 100)}% ${reference}, ${Math.round(w * 100)}% ${currentSeason} (season blend after ${teamGames} games, w = g/(g+40)).`);
  for (const n of names) {
    if (n.status === "ambiguous") result.assumptions.push(`"${n.input}" could be more than one player; counted as an average player until clarified.`);
    if (n.status === "not_found") result.assumptions.push(`"${n.input}" was not found (misspelled, or a rookie not in the data yet); counted as an average player.`);
  }
  const ranking = CATEGORIES.map((c) => ({ category: c, band: result.categories[c].band, percentile: Math.round(result.categories[c].percentile) }))
    .sort((a, b) => b.percentile - a.percentile);
  const matchup = input.matchup ? runMatchup(input, snapshot, reference, currentSeason, baseline, names) : undefined;
  // Issue #68: with a live score and daily lineups, each waiver move also gets this matchup's number from the streaming model.
  const live = input.waiver && matchup ? liveWaiverOf(input, matchup, (add, drop, alts) =>
    liveMoveScore(runMatchup(liveMoveInput(input, add, drop, alts), snapshot, reference, currentSeason, baseline, [], true).daily, add.name, drop, alts),
  (adds, drops, o) => runMatchup(livePlanInput(input, adds, drops, o), snapshot, reference, currentSeason, baseline, [], true).daily?.stream_plan) : undefined;
  const waiver = input.waiver ? runWaiver(input, snapshot, reference, currentSeason, baseline, matchup?.category_status?.categories, live) : undefined;
  const trade = input.trade ? runTrade(input, snapshot, reference, currentSeason, baseline) : undefined;
  return {
    ...result,
    snapshot: { generated_at: snapshot.generated_at, reference_season: snapshot.reference_season },
    baseline: blendInfo,
    league: input.league, names, ranking,
    percentile_basis: percentileBasis({
      teams, leagues: benchmark.leagues, counted: result.players.filter((p) => p.counted).length, week: false,
      il: result.players.filter((p) => p.status === "IL").map((p) => p.name),
      daily: input.league.lineup_lock === "daily",
    }),
    warnings: [...leftOutWarnings([names, matchup?.names, waiver?.names, trade?.names]), ...(matchup?.so_far_notes ?? []).map((n) => `WARNING: ${n}`)],
    ...(matchup ? { matchup } : {}),
    ...(waiver ? { waiver } : {}),
    ...(trade ? { trade } : {}),
  };
}

/** One visible line per player left out of the numbers (not found, or could be several players), across every list of names. */
export function leftOutWarnings(lists: (NameResult[] | undefined)[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const n of lists.flatMap((l) => l ?? [])) {
    if (n.status === "matched" || seen.has(n.input)) continue;
    seen.add(n.input);
    out.push(n.status === "ambiguous"
      ? `WARNING: "${n.input}" could be ${n.candidates?.map((c) => c.name).join(", ") ?? "more than one player"}; left out of the numbers until you say which.`
      : `WARNING: "${n.input}" was not found${n.closest?.length ? ` (closest: ${n.closest.map((c) => c.name).join(", ")})` : ""}; left out of the numbers until you say which player.`);
  }
  return out;
}

/**
 * The lineup the user's league plays: a number of starters, or a list of slots. `slots` (count) is always set.
 * league.slots wins over lineup_slots; a lineup_slots that disagrees with it is refused rather than guessed.
 */
export function lineupSetting(input: AnalyzeInput, lineupSlots: number | undefined, label = "lineup_slots"): { slots: number; slotList?: string[] } {
  const { roster_spots } = input.league;
  if (input.league.slots) {
    const list = parseSlots(input.league.slots);
    if (lineupSlots !== undefined && lineupSlots !== list.length) throw new Error(`${label} (${lineupSlots}) does not match league.slots (${list.length} slots): give one or the other`);
    return { slots: list.length, slotList: list };
  }
  const slots = lineupSlots ?? roster_spots;
  if (!Number.isInteger(slots) || slots < 1 || slots > 20) throw new Error(`${label} must be a whole number from 1 to 20`);
  return { slots };
}

/** Today for injury windows: the user's `as_of`, else the snapshot's date. */
export const asOfOf = (input: AnalyzeInput, snapshot: Snapshot): string => input.as_of ?? snapshot.generated_at.slice(0, 10);

/**
 * Snapshot with the request's day-by-day schedule added (issue #66): the request's days replace the data file's over the dates
 * they cover (first to last given day), and the file's schedule is kept before and after them. A request that sends only this
 * matchup's days so leaves the rest of the season in place for the trade, outlook and waiver horizons.
 */
export function withScheduleDays(input: AnalyzeInput, snapshot: Snapshot): Snapshot {
  const given = input.schedule_days;
  if (!given) return snapshot;
  const dates = Object.keys(given).sort();
  const own = snapshot.schedule?.days;
  if (dates.length === 0 || !own) return { ...snapshot, schedule: { source: snapshot.schedule?.source ?? "request", ...snapshot.schedule, days: given } };
  const lo = dates[0]!, hi = dates[dates.length - 1]!;
  const keep = Object.keys(own).filter((d) => d < lo || d > hi);
  const days = Object.fromEntries([...keep, ...dates].sort().map((d) => [d, given[d] ?? own[d]!]));
  return { ...snapshot, schedule: { source: snapshot.schedule?.source ?? "request", ...snapshot.schedule, days } };
}

/** Last day the data has a schedule for (day by day, or the weekly table's last week). Empty without a schedule. */
export function scheduleEnd(snapshot: Snapshot): string {
  const days = Object.keys(snapshot.schedule?.days ?? {}).sort();
  const weeks = snapshot.schedule?.weeks ?? [];
  const lastDay = days[days.length - 1] ?? "", lastWeek = weeks.length ? addDays(weeks[weeks.length - 1]!.start, 6) : "";
  return lastWeek > lastDay ? lastWeek : lastDay;
}

/**
 * Last day of the NBA regular season (issue #66): where the data's schedule ends, when that is in March or later of the
 * season's second year. When the data stops earlier (a file or request with only the next weeks), the Sunday on or before
 * April 12 is assumed: the NBA regular season ends about then.
 */
export function regularSeasonEnd(snapshot: Snapshot): string {
  const end = scheduleEnd(snapshot);
  const today = snapshot.generated_at.slice(0, 10);
  const y = String(Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 8 ? 1 : 0));
  if (end.slice(0, 4) === y && end.slice(5, 7) >= "03") return end;
  const apr12 = `${y}-04-12`;
  return addDays(apr12, -new Date(apr12 + "T00:00:00Z").getUTCDay());
}

/** Issue #83: `league.season_end` when given (checked), else undefined. */
export function seasonEndOf(input: AnalyzeInput): string | undefined {
  const e = input.league.season_end;
  if (e === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e)) throw new Error("league.season_end must be a date (YYYY-MM-DD): the last day of the fantasy playoffs");
  return e;
}
/** Issue #83: weeks or matchup periods that start on or before the fantasy season's last day (all of them without one). */
export const untilSeasonEnd = <T extends { start: string }>(input: AnalyzeInput, list: T[]): T[] => {
  const e = seasonEndOf(input);
  return e ? list.filter((w) => w.start <= e) : list;
};

/**
 * Issue #225: trades count the regular season only. With `league.playoffs.first_week`, weeks or matchup periods from it on are
 * left out (Daniel, Dec 18). Waivers and outlooks keep their own horizons (`input.trade` absent there).
 */
export const beforePlayoffs = <T extends { start: string }>(input: AnalyzeInput, list: T[]): T[] => {
  const pf = input.trade ? input.league.playoffs?.first_week : undefined;
  return pf ? list.filter((w) => w.start < pf) : list;
};

/**
 * Issue #225: trades are valued per week from the next matchup period after `as_of`: the period under way and past ones are
 * left out. The snapshot moves to the day after the period holding `as_of`, and `as_of` is pinned so injury windows still count
 * from today.
 */
export function tradeStart(input: AnalyzeInput, snapshot: Snapshot): { input: AnalyzeInput; snapshot: Snapshot } {
  const asOf = asOfOf(input, snapshot);
  const period = periodAt(mondayOf(asOf), checkPeriods(input.league.matchup_periods, "league.matchup_periods"));
  return { input: { ...input, as_of: asOf }, snapshot: afterMatchup(snapshot, period.end) };
}

/**
 * The matchup period at `weekStartIn` (issue #43): an ordinary week, or a longer period from `matchup.period_end` or
 * `league.matchup_periods`, with its games per team and TBD slots. A week inside a longer period moves to the period's start.
 */
export function matchupPeriod(
  input: AnalyzeInput, snapshot: Snapshot, weekStartIn: string, fallback?: { games: Record<string, number>; tbd_slots?: number },
): { period: Period; long: boolean; weekStart: string; week?: { games: Record<string, number>; tbd_slots?: number }; tbd: number; tbdNote?: string; maxLeft: number } {
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const period = periodAt(weekStartIn, periods, input.matchup?.period_end);
  if (period.days === 7) {
    const week = scheduleWeeks(snapshot).find((w) => w.start === weekStartIn) ?? fallback;
    return { period, long: false, weekStart: weekStartIn, ...(week ? { week } : {}), tbd: week?.tbd_slots ?? 0, maxLeft: 7 };
  }
  const pg = periodGames(snapshot, scheduleWeeks(snapshot), period);
  return {
    period, long: true, weekStart: period.start, ...(pg ? { week: { games: pg.games, ...(pg.tbd ? { tbd_slots: pg.tbd } : {}) } } : {}),
    tbd: pg?.tbd ?? 0, ...(pg?.tbd ? { tbdNote: PERIOD_TBD_NOTE(pg.tbd, period, pg.tbdDays) } : {}), maxLeft: period.days,
  };
}

/** The waiver and trade note for a horizon that holds a matchup period longer than a week (issue #43). */
export function periodsNote(assumptions: string[], scheduled: PeriodWeek[]): void {
  const long = scheduled.filter((w) => w.weeks !== 1);
  if (long.length === 0) return;
  assumptions.push(`Each entry of the horizon is one matchup period: ${long.map((w) => `${w.start} to ${w.end}`).join(", ")} ${long.length === 1 ? "is" : "are"} longer than a week and count${long.length === 1 ? "s" : ""} as one matchup with all ${long.length === 1 ? "its" : "their"} games. ` +
    PERIOD_LUCK_NOTE(periodFrom(long[0]!.start, long[0]!.end)).replace(/^This matchup period runs [^:]*: games, the share left and luck all cover the whole period\. /, ""));
}

/** Schedule weeks from `first` as matchup periods (a two-week period is one entry), for the waiver and trade horizons. */
export function movePeriods(input: AnalyzeInput, weeks: SnapshotWeek[], first: string): { list: PeriodWeek[]; first: string } {
  const periods = checkPeriods(input.league.matchup_periods, "league.matchup_periods");
  const start = periods.length ? periodAt(first, periods).start : first;
  return { list: mergeIntoPeriods(weeks.filter((w) => w.start >= start), periods), first: start };
}

/** Issue #108: the keys the nine-category live score reads, and other names for them (the custom-category spellings). */
const NINE_SO_FAR_KEYS = new Set(["pts", "reb", "ast", "stl", "blk", "fg3m", "tov", "fgm", "fga", "ftm", "fta", "fg_pct", "ft_pct"]);
const NINE_SO_FAR_ALIASES: Readonly<Record<string, string>> = { turnovers: "tov", to: "tov", "3pm": "fg3m", points: "pts" };
const SO_FAR_META = new Set(["you", "opponent", "games_left", "remaining_share"]);
/** Both sides with other names read as the stat (the stat's own key wins), and unknown keys named in `notes` and `card`. */
function nineSoFar(sf: NonNullable<MatchupInput["so_far"]>, notes: string[], card: string[]): NonNullable<MatchupInput["so_far"]> {
  const unknown = new Set<string>();
  const label = { you: "your side", opponent: "the opponent" } as const;
  const side = (x: BankedStats | undefined, w: "you" | "opponent"): BankedStats => {
    if (!x || typeof x !== "object") return x as unknown as BankedStats;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) if (NINE_SO_FAR_KEYS.has(k)) out[k] = v;
    for (const [k, v] of Object.entries(x)) {
      if (NINE_SO_FAR_KEYS.has(k)) continue;
      const to = NINE_SO_FAR_ALIASES[k];
      if (!to) { unknown.add(k); continue; }
      if (out[to] === undefined) out[to] = v;
      else if (typeof v === "number" && typeof out[to] === "number" && Math.abs(v - (out[to] as number)) > 0.5) notes.push(`so_far gives ${k} (${v}) and ${to} (${out[to]}) for ${label[w]}: ${to} is used; check the numbers read from the page.`);
    }
    return out as unknown as BankedStats;
  };
  const out = { ...sf, you: side(sf.you, "you"), opponent: side(sf.opponent, "opponent") };
  for (const k of Object.keys(sf)) if (!SO_FAR_META.has(k)) unknown.add(k);
  if (unknown.size) {
    notes.push(`so_far has key${unknown.size === 1 ? "" : "s"} the engine does not know (${[...unknown].join(", ")}): ignored.`);
    card.push(`Live score: ${[...unknown].join(", ")} not recognised, ignored.`);
  }
  return out;
}

/** Weekly head-to-head simulation (D12). Every player is estimated the same way as in the team assessment. */
function runMatchup(
  input: AnalyzeInput, snapshot: Snapshot, reference: string, currentSeason: string,
  baseline: ReturnType<typeof buildBaseline>, mineNames: NameResult[], gtdOff = false,
): MatchupOutput {
  const m = input.matchup!;
  const { teams, roster_spots } = input.league;
  const { slots, slotList } = lineupSetting(input, m.lineup_slots, "matchup.lineup_slots");
  const lineupSlots: Slots = slotList ?? slots;
  // Issue #158: with named slots, a player sent with no positions could only fill UTIL, which turned a 48-game opponent into a 14-game one with no warning. Stop and name them.
  if (slotList) {
    const none = (list: PlayerRef[] | undefined) => (list ?? []).filter((r) => r.status !== "IL" && !parsePositions(r.positions)).map((r) => r.name);
    const you = none(input.roster), them = none(m.opponent);
    if (you.length || them.length)
      throw new Error(`positions_missing: the league has named lineup slots, so every active player needs his positions, and none were sent for ${[...(you.length ? [`your roster: ${you.join(", ")}`] : []), ...(them.length ? [`the opponent: ${them.join(", ")}`] : [])].join("; ")}. Without them a player can only fill a UTIL slot and the result is wrong. Read them from the league host (the Yahoo connector sends them) and run again; no result is shown.`);
  }
  const assumptions: string[] = [];
  // The matchup period (issue #43): an ordinary week, or two NBA weeks merged by the host.
  const mp = matchupPeriod(input, snapshot, m.week_start ?? mondayOf(snapshot.generated_at));
  // Issue #108: other names for a banked stat are read as that stat; a key the engine does not read is said, never dropped silently.
  const soFarNotes: string[] = [], soFarCard: string[] = [];
  const sfIn = m.so_far ? nineSoFar(m.so_far, soFarNotes, soFarCard) : undefined;
  if (sfIn) {
    if (!m.opponent || m.opponent.length === 0) throw new Error("matchup.so_far needs a real matchup.opponent");
    if (sfIn.games_left) {
      for (const [t, n] of Object.entries(sfIn.games_left))
        if (!(Number.isInteger(n) && n >= 0 && n <= mp.maxLeft)) throw new Error(`matchup.so_far.games_left: ${t} must be a whole number of games from 0 to ${mp.maxLeft}`);
    } else if (!(sfIn.remaining_share! >= 0 && sfIn.remaining_share! <= 1))
      throw new Error("matchup.so_far needs games_left, or remaining_share between 0 and 1");
    for (const side of [sfIn.you, sfIn.opponent])
      for (const k of ["pts", "reb", "ast", "stl", "blk", "fg3m", "tov", "fgm", "fga", "ftm", "fta"] as const)
        if (side?.[k] !== undefined && !(typeof side[k] === "number" && side[k]! >= 0)) throw new Error(`matchup.so_far: ${k} must be a number of 0 or more for both sides`);
  }
  // The live score: exact (counts), estimated (only FG% / FT%) or fresh-week (not usable: the whole week is simulated from 0-0).
  const countKeys = ["pts", "reb", "ast", "stl", "blk", "fg3m", "tov"] as const;
  const usable = Boolean(sfIn) && (["you", "opponent"] as const).every((w) => countKeys.every((k) => typeof sfIn![w]?.[k] === "number"));
  // Issue #89: a period that starts after as_of has no live score: "not_started", not "fresh-week".
  const notStarted = mp.period.start > asOfOf(input, snapshot);
  const liveScore: LiveScore = sfIn && usable ? liveScoreOf([sfIn.you, sfIn.opponent], { fg: true, ft: true }) : notStarted ? "not_started" : "fresh-week";
  const sf = liveScoreRead(liveScore) ? sfIn : undefined;
  if (sfIn && !sf && !notStarted) {
    assumptions.push(FRESH_WEEK_NOTE);
    const lack = (["you", "opponent"] as const).flatMap((w) => countKeys.filter((k) => typeof sfIn[w]?.[k] !== "number").map((k) => `${k}${w === "you" ? "" : " (opponent)"}`));
    if (lack.length) soFarCard.push(`Live score not used (missing ${lack.join(", ")}): the week starts from 0-0.`);
  }
  for (const n of soFarNotes) assumptions.push(`WARNING: ${n}`);

  // Games per team this matchup period, from the schedule in the snapshot.
  const weekStart = mp.weekStart;
  const week = mp.week;
  const pw = mp.long ? { periodWeeks: mp.period.weeks } : {};
  const gamesFor = (team: string | undefined): number => (week && team ? (week.games[team] ?? 0) : DEFAULT_WEEK_GAMES * mp.period.weeks);
  const fromSchedule = Boolean(week);
  const tbd = mp.tbd;
  const span = mp.long ? `the matchup period ${mp.period.start} to ${mp.period.end} (${mp.period.days} days)` : `the week of ${weekStart}`;
  assumptions.push(
    fromSchedule
      ? `Games per player come from the NBA schedule for ${span}. Injuries and rest days are not modelled${m.scenarios?.length ? " except the scenarios you gave" : ""}.`
      : mp.long
        ? `No schedule for ${span} in the data, so every player gets an average of ${DEFAULT_WEEK_GAMES} games a week. A real period with more or fewer games changes the picture.`
        : `No schedule for the week of ${weekStart} in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games. A real week with more or fewer games changes the picture.`,
  );

  // Everyone estimated once.
  const horizon: Horizon = input.basis_horizon ?? "pickup";
  const estimated = estimatePlayers(snapshot, reference, currentSeason, baseline, horizon);
  assumptions.push(formNote(horizon, splitsFor(snapshot.recent, currentSeason)));
  if (tbd > 0)
    assumptions.unshift(mp.tbdNote ?? `WARNING: ${tbd} game slot(s) in the week of ${weekStart} are still "TBD" in the NBA schedule, so some teams' game counts may be too low. Check the real schedule and treat these numbers as rougher.`);
  const leftFor = (team: string | undefined): number => (sf?.games_left && team ? (sf.games_left[team] ?? 0) : 0);
  const ctx = {
    snapshot, estimated, gamesFor, weekStart: fromSchedule ? weekStart : null, ...(mp.long ? { weekEnd: mp.period.end } : {}), asOf: asOfOf(input, snapshot), ramp: input.ramp,
    scenarios: m.scenarios ?? [], slots: lineupSlots, daily: input.league.lineup_lock === "daily", ...(sf?.games_left ? { leftFor } : {}), assumptions,
    ...(input.il_returns ? { ilReturns: roster_spots, weekOf: weekStart } : {}),
  };
  const toWeekly = (s: SideResult) => s.chosen.map((x) => ({ averages: x.entry.averages, games: countedGames(x), value: x.entry.value, positions: x.positions }));
  const weeklyOf = (list: PlayerRef[], label: string, side: "you" | "opponent"): { totals: WeeklyTotals; remaining: WeeklyTotals; share: number; names: NameResult[]; rows: PlayerGames[]; res: SideResult; banked?: BankedStats & WeeklyTotals } => {
    const res = resolveSide(list, label, side, { ...ctx, ...(side === "you" && m.lineup ? { lineup: m.lineup } : {}) });
    const players = toWeekly(res);
    const totals = weeklyTotals(players, res.slots);
    if (!sf) return { totals, remaining: totals, share: 1, names: res.names, rows: res.playerRows, res };
    const given = side === "you" ? sf.you : sf.opponent;
    const bankedOf = (playedGames: (x: SideResult["chosen"][number]) => number): BankedStats & WeeklyTotals => {
      const pl = weeklyTotals(res.chosen.map((x, i) => ({ ...players[i]!, games: playedGames(x) })), res.slots);
      const { fg_pct: _a, ft_pct: _b, ...rest } = given;
      return { ...rest, ...bankedShooting(given, pl) } as BankedStats & WeeklyTotals;
    };
    if (!sf.games_left) return { totals, remaining: scaledTotals(totals, sf.remaining_share!), share: sf.remaining_share!, names: res.names, rows: res.playerRows, res, banked: bankedOf((x) => countedGames(x) * (1 - sf.remaining_share!)) };
    // Each player's remaining games are his own team games left. The lineup is the one that counts, as in weeklyTotals.
    const left = res.chosen.map((x, i) => ({ ...players[i]!, games: countedLeft(x) }));
    const full = res.chosen.reduce((s, x) => s + countedGames(x), 0), rest = res.chosen.reduce((s, x) => s + countedLeft(x), 0);
    return { totals, remaining: weeklyTotals(left, res.slots), share: full > 0 ? Math.min(1, rest / full) : 1, names: res.names, rows: res.playerRows, res, banked: bankedOf((x) => Math.max(0, countedGames(x) - countedLeft(x))) };
  };

  const me = weeklyOf(input.roster, "your", "you");
  let opponents: WeeklyTotals[];
  let names = me.names;
  let opp: ReturnType<typeof weeklyOf> | undefined;
  if (m.opponent && m.opponent.length > 0) {
    const o = (opp = weeklyOf(m.opponent, "opponent", "opponent"));
    opponents = [o.totals];
    names = [...me.names, ...o.names.map((n) => ({ ...n, input: `${n.input} (opponent)` }))];
  } else {
    const pool = [...estimated.values()];
    // Issue #90: in a daily-lock league your side is fielded day by day (#87), so the typical opponents are too, as in waivers and trades.
    const days = typicalOpponentDays(input, snapshot, week ? weekStart : null, gamesFor, mp.period.days);
    opponents = typicalOpponents(pool, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 300, seed: input.seed ?? 1, ...(days ? { daily: days } : {}) });
    assumptions.push(
      `Typical opponents: ${opponents.length} teams from ${300} simulated ${teams}-team drafts, each playing its best ${slots} players${days ? " each day among those with a game" : ""}. Positions are ignored for them${slotList ? "; your team uses the league's real slots" : ""}.`,
    );
  }
  const weeks = m.weeks ?? DEFAULT_WEEKS;
  const each = formatOf(input.league).each;
  const ec = each ? { eachCategory: each } : {};
  const progressOf = (a: typeof me) => ({ me: { banked: a.banked!, remaining: a.remaining, share: a.share }, opponent: { banked: opp!.banked!, remaining: opp!.remaining, share: opp!.share } });
  const r = simulateWeeks(me.totals, opponents, {
    weeks, seed: input.seed ?? 1, slots, ...pw, ...ec,
    ...(sf && opp ? { progress: progressOf(me) } : {}),
  });
  let recommended: MatchupOutput["recommended_lineup"];
  if (me.res.recommended) {
    const altRes = resolveSide(input.roster, "your", "you", { ...ctx, assumptions: [] }); // same roster, model-chosen lineup
    const altTotals = weeklyTotals(toWeekly(altRes), altRes.slots);
    const altLeft = altRes.chosen.map((x, i) => ({ ...toWeekly(altRes)[i]!, games: countedLeft(x) }));
    const altFull = altRes.chosen.reduce((s, x) => s + countedGames(x), 0), altRest = altRes.chosen.reduce((s, x) => s + countedLeft(x), 0);
    const altSide = sf && opp
      ? { remaining: sf.games_left ? weeklyTotals(altLeft, altRes.slots) : scaledTotals(altTotals, sf.remaining_share!), share: sf.games_left ? (altFull > 0 ? Math.min(1, altRest / altFull) : 1) : sf.remaining_share! }
      : undefined;
    const ra = simulateWeeks(altTotals, opponents, {
      weeks, seed: input.seed ?? 1, slots, ...pw, ...ec,
      ...(sf && opp && altSide ? { progress: progressOf({ ...me, remaining: altSide.remaining, share: altSide.share }) } : {}),
    });
    recommended = { players: altRes.chosen.map((x) => ({ name: x.entry.name, ...(altRes.slotOf.has(x) ? { slot: altRes.slotOf.get(x) } : {}) })), week_win_pct: Math.round(ra.weekWin * 100), ...(ra.each ? { expected_categories_won: r2(ra.each.score) } : {}) };
    assumptions.push(`Your lineup is not the best fit for the slots by this model. The recommendation is shown with its ${each ? "expected categories won" : "win chance"}; the numbers above use the lineup you gave.`);
  }
  if (sf)
    assumptions.push(
      sf.games_left
        ? `The ${mp.long ? "matchup period" : "week"} is under way: stats already banked are kept, and the games still to play (your lineup has ${Math.round(me.share * 100)}% of its ${mp.long ? "period" : "week"} left, theirs ${Math.round(opp!.share * 100)}%) are simulated from each player's own team games left, per-game averages and luck. Games in progress or already counted by the league site must not be in the games left.`
        : `The week is under way: stats already banked are kept, and the remaining ${Math.round(sf.remaining_share! * 100)}% of each team's games are simulated from per-game averages plus luck. Every player is assumed to have that same share of his week left, which is rough when a team's games are lopsided.`,
    );
  if (liveScore === "estimated") assumptions.push(`LIVE SCORE ESTIMATED: ${ATTEMPTS_ESTIMATE_NOTE}`);
  const outQ = outQuestion(me.res, opp?.res);
  const availabilityApplied = [...me.res.rows, ...(opp?.res.rows ?? [])].some((x) => x.lost > 0 || x.av);
  if (availabilityApplied)
    assumptions.push("Some players' games were changed by an injury status read from the league page or by a scenario you gave. Scenarios and a return day are your assumptions, not measured facts; a ramp-up after a return (default 80% output for 3 games) is also an assumption.");
  // Decided / in play / swing (issue #47): a real opponent only. Same simulated weeks as `categories`.
  let categoryStatus: MatchupOutput["category_status"];
  // Issue #222: a live waiver re-run (moves_only) reads only the streaming moves, so the category status is skipped.
  if (opp && !m.daily?.stream?.moves_only && !m.daily?.stream?.plan_only) {
    const zeroT = (): WeeklyTotals => ({ pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 });
    const prog = (x: typeof me) => (sf ? { banked: x.banked!, remaining: x.remaining, share: x.share } : { banked: zeroT(), remaining: x.totals, share: 1 });
    const avail = resolveAvailability(input.availability, snapshot.players);
    const faLeft = (team?: string) => (sf?.games_left ? leftFor(team) : sf ? gamesFor(team) * sf.remaining_share! : gamesFor(team));
    const adds = input.league.lineup_lock === "weekly" ? 0 : Math.min(m.daily?.stream?.adds_left ?? DEFAULT_TEST_ADDS, DEFAULT_TEST_ADDS);
    const pool = adds > 0 ? testPool(estimated, { teams, roster_spots }, [...me.res.rows, ...opp.res.rows].map((x) => x.entry.id), avail, snapshot, m.daily?.stream?.candidates)
      .map((e) => weeklyTotals([{ averages: e.averages, games: faLeft(e.team), value: e.value }], 1)) : [];
    const scale = luckScale(slots) * (mp.long ? periodLuck(mp.period.weeks) : 1);
    const sharePlayed = sf ? Math.max(0, Math.min(1 - me.share, 1 - opp.share)) : 0;
    categoryStatus = {
      share_played: Math.round(sharePlayed * 100) / 100, adds_tested: adds,
      categories: classifyCategories({
        categories: [...CATEGORIES], chance: r.categories, me: prog(me), opponent: prog(opp), pool, adds, sharePlayed, scale,
        simulate: (a, b) => simulateWeeks(a.remaining, [b.remaining], { weeks, seed: input.seed ?? 1, slots, ...pw, ...ec, progress: { me: a, opponent: b } }).categories,
      }),
    };
  }
  let daily: MatchupOutput["daily"];
  if (m.daily) {
    if (m.daily.from && m.daily.from > weekStart && !sf) throw new Error("matchup.daily.from is later than the week's start: give matchup.so_far with the stats already banked (counts, or at least FG% and FT%)");
    const zero = (): WeeklyTotals => ({ pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 });
    const engine: DailyEngine<WeeklyTotals> = {
      empty: zero,
      plus: (x, y) => { const o = zero(); for (const k of Object.keys(o) as (keyof WeeklyTotals)[]) o[k] = x[k] + y[k]; return o; },
      dayTotals: (ps) => weeklyTotals(ps.map((p) => ({ averages: p.entry.averages, games: p.weight, value: p.entry.value, positions: p.positions })), lineupSlots),
      outcome: (remaining, share, n, od) => {
        const s = simulateWeeks(sf ? me.totals : remaining, od && !sf ? [od.remaining] : opponents, {
          weeks: n, seed: input.seed ?? 1, slots, ...pw, ...ec,
          ...(sf && opp ? { progress: { me: { banked: me.banked!, remaining, share }, opponent: { banked: opp.banked!, remaining: od ? od.remaining : opp.remaining, share: od ? od.share : opp.share } } } : {}),
        });
        return { win: s.weekWin, distribution: s.distribution, categories: s.categories, ties: s.categoryTies, ...(s.each ? { each: s.each } : {}) };
      },
    };
    // Issue #58: drops are checked against the rest of the season, on the weeks after this matchup. Issue #64: with daily lineups
    // (a daily section is only run for a daily-lock league), so a bench player who starts on off-nights has a cost.
    const guard = m.daily.stream ? () => {
      const w = { lineup_slots: m.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
      const st = moveSetup({ ...input, league: { ...input.league, lineup_lock: "daily" }, waiver: w, trade: undefined }, w, afterMatchup(snapshot, mp.period.end), reference, currentSeason, baseline, "rest_of_season");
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
  assumptions.push(
    `Week-to-week luck is measured on 2025-26 weekly results after removing game counts. ${weeks} simulated weeks, fixed seed, so the same inputs give the same answer. ` +
      `The simulation does not model ${availabilityApplied ? "other injuries, " : "injuries, "}lineup moves or streaming during the week${daily ? " except in the daily section" : ""}.`,
  );
  const pct = (x: number) => Math.round(x * 100);
  const out: Omit<MatchupOutput, "card"> = {
    week_start: week ? weekStart : null,
    ...(mp.long ? { matchup_period: { start: mp.period.start, end: mp.period.end, days: mp.period.days } } : {}),
    games_source: fromSchedule ? "schedule" : "assumed",
    schedule_incomplete: tbd > 0,
    opponent: m.opponent && m.opponent.length > 0 ? "roster" : "typical",
    lineup_slots: slots,
    weeks,
    so_far_counted: Boolean(sf), ...(soFarNotes.length ? { so_far_notes: soFarNotes } : {}),
    live_score: liveScore,
    categories: Object.fromEntries(CATEGORIES.map((c) => [c, pct(r.categories[c])])) as Record<Category, number>,
    week_win_pct: pct(r.weekWin),
    ...(r.each ? { each_category: eachOut(r.each, r.categoryTies, CATEGORIES), each_category_prob: r.each } : {}),
    distribution_pct: r.distribution.map(pct),
    rosters: { you: me.rows, ...(opp ? { opponent: opp.rows } : {}) },
    lineup_source: m.lineup && m.lineup.length > 0 ? "user" : "recommended",
    ...(recommended ? { recommended_lineup: recommended } : {}),
    availability_applied: availabilityApplied,
    ...(outQ ? { out_players: outQ } : {}),
    ...(daily ? { daily } : {}),
    week_win_prob: r.weekWin,
    week_tie_prob: 0,
    ...(categoryStatus ? { category_status: categoryStatus } : {}),
    names,
    assumptions,
    players_basis: playersBasis([input.roster, m.opponent, m.daily?.stream?.candidates], snapshot, estimated),
  };
  // Issue #76: each GTD player scored as sitting his next game (today with daily lineups), the same matchup re-run.
  const gtd = gtdOff ? [] : gtdChecks({
    roster: input.roster, snapshot, asOf: ctx.asOf, weekStart: fromSchedule ? weekStart : null, periodEnd: mp.period.end, gamesFor, daily: Boolean(daily), base: out,
    sitting: (name, date) => runMatchup(sitOne(input, name, date), snapshot, reference, currentSeason, baseline, [], true),
  });
  if (gtd.length) { out.gtd = gtd; if (daily) daily.gtd_lines = gtd.flatMap((g) => g.lines); }
  const gtdLines = gtd.flatMap((g) => g.lines);
  const card = buildMatchupCard(out, {
    snapshot, periodEnd: mp.period.end, asOf: ctx.asOf, me: me.res, ...(opp ? { opp: opp.res } : {}), gamesFor,
    points: false, categoryOrder: [...CATEGORIES], ...(m.week_label ? { weekLabel: m.week_label } : {}), ...(m.opponent_name ? { opponentName: m.opponent_name } : {}),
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

/** Issue #76: the same request with one of your players out on one day only (no ramp-up after), and no streaming. */
export function sitOne(input: AnalyzeInput, name: string, date: string): AnalyzeInput {
  const m = input.matchup!;
  return {
    ...input,
    matchup: { ...m, scenarios: [...(m.scenarios ?? []), { name, out_from: date, out_until: date, ramp: false }], ...(m.daily ? { daily: { ...m.daily, stream: undefined } } : {}) },
  };
}

/**
 * The free agents the category test (issue #47) gives the side behind: the TEST_POOL_SIZE players ranked just below the ones a
 * league of this size rosters (teams x roster spots, by value), as measured in the back-test, plus the streaming candidates the
 * user sent; nobody on either roster, nobody the user excluded, doubtful players at reduced games.
 */
export const TEST_POOL_SIZE = 250;
export function testPool(
  estimated: Map<number, Entry>, league: { teams: number; roster_spots: number }, rostered: number[], avail: ResolvedAvailability, snapshot: Snapshot, extra?: { name: string }[],
): Entry[] {
  const skip = new Set([...rostered, ...avail.exclude]);
  const ranked = [...estimated.values()].sort((a, b) => b.value - a.value).slice(league.teams * league.roster_spots, league.teams * league.roster_spots + TEST_POOL_SIZE);
  const extraIds = (extra ?? []).map((c) => resolvePlayer(c.name, snapshot.players)).flatMap((h) => (h.status === "matched" ? [h.player.id] : []));
  const out = new Map<number, Entry>();
  for (const e of [...ranked, ...extraIds.map((id) => estimated.get(id)).filter((e): e is Entry => Boolean(e))])
    if (!skip.has(e.id)) out.set(e.id, avail.doubtful.has(e.id) ? scaleEntry(e, DOUBTFUL_SHARE) : e);
  return [...out.values()];
}

/** Everyone in the snapshot valued on current form for `horizon` (issue #45), with a ranking value. */
function estimatePlayers(snapshot: Snapshot, reference: string, currentSeason: string, baseline: ReturnType<typeof buildBaseline>, horizon: Horizon): Map<number, Entry> {
  const out = new Map<number, Entry>();
  const recent = splitsFor(snapshot.recent, currentSeason), seasonGames = seasonGamesOf(snapshot.players, currentSeason);
  for (const p of snapshot.players) {
    const e = estimateForm(p, { reference, current: currentSeason, horizon, recent, seasonGames });
    if (!e.averages) continue;
    const z = categoryZ(e.averages, baseline);
    out.set(p.id, { id: p.id, name: p.name, averages: e.averages, team: p.team, value: fantasyValueOf(z), confidence: e.confidence, effectiveGames: e.effectiveGames, ...(e.basis ? { basis: e.basis } : {}) });
  }
  return out;
}

/** What each named player is valued on (issue #45), by the name the data uses. Unmatched names are left out. */
export function playersBasis(lists: (PlayerRef[] | undefined)[], snapshot: Snapshot, estimated: Map<number, Entry>): Record<string, PlayerBasis> {
  const out: Record<string, PlayerBasis> = {};
  for (const r of lists.flatMap((l) => l ?? [])) {
    const hit = resolvePlayer(r.name, snapshot.players);
    const b = hit.status === "matched" ? estimated.get(hit.player.id)?.basis : undefined;
    if (b && hit.status === "matched") out[hit.player.name] = b;
  }
  return out;
}

export interface MoveSetup {
  env: MoveEnv;
  /** Issue #72: what an open roster spot is worth (a streaming spot), used in place of `env.replacement` by trades. */
  openSpot: Entry;
  /** Issue #72: a waiver's real open roster spot: the top-5 free-agent average, without the 1.33. */
  waiverSpot: Entry;
  /** Trades (issue #39): the same environment over every week left in the regular season. Absent: no day-by-day schedule, or `trade.horizon` "weeks". */
  season?: SeasonSetup;
  estimated: Map<number, Entry>;
  weeksUsed: string[];
  gamesSource: "schedule" | "assumed";
  scheduleIncomplete: boolean;
  assumptions: string[];
  /** Issue #56: the last day of the first matchup period (its first and last day) when it is longer than a week (an OUT tag with no date is out through it). */
  firstPeriod?: { start: string; end: string };
  /** Issue #226: trades with the league's real rosters. */
  real?: RealSetup;
  /** Issue #213: how many leaguemates' real rosters the moves are scored against (absent: typical opponents). */
  leaguemates?: number;
}

/** Issue #226: a trade judged against the league's real teams. */
export interface RealSetup {
  /** "schedule": your side faces the opponent on your schedule each week; "league_average": the average of the other teams. */
  basis: "schedule" | "league_average";
  /** The other team's weeks (near-term and rest of season): against the average of the teams other than theirs. */
  partnerEnv: MoveEnv; partnerSeason?: MoveEnv;
  /** Your weeks after the trade, when your schedule meets the trade partner (their roster changes too). */
  after?: (nextTheirs: Entry[]) => { env: MoveEnv; season?: MoveEnv };
}
type Mk = (start: string | null, games: Record<string, number> | null, p?: { end: string; weeks: number }, rosters?: Entry[][]) => WeekEnv;

/**
 * Issue #226: the league's real teams for a trade (`trade.league_rosters`), or undefined without them. Rosters are read as they
 * are today; players on an injured-list slot count for nothing. The partner is the team flagged `partner`, else the one sharing
 * the most players with `trade.other_roster`.
 */
export function realTeams(input: AnalyzeInput, snapshot: Snapshot, estimated: Map<number, Entry>): { teams: Map<string, Entry[]>; partner?: string; schedule: Map<string, string>; mine: Entry[] } | undefined {
  const t = input.trade, lr = t?.league_rosters;
  if (!t || !lr?.length) return undefined;
  const teams = new Map(lr.map((x) => [x.team, resolveList(x.roster, snapshot, estimated, [])]));
  let partner = lr.find((x) => x.partner)?.team;
  if (!partner && t.other_roster?.length) {
    const ids = new Set(resolveList(t.other_roster, snapshot, estimated, []).map((p) => p.id));
    const best = [...teams].map(([n, r]) => [n, r.filter((p) => ids.has(p.id)).length] as const).sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0) partner = best[0];
  }
  const schedule = new Map<string, string>();
  for (const w of t.schedule ?? []) {
    if (!teams.has(w.opponent)) throw new Error(`trade.schedule names "${w.opponent}", which is not a team in trade.league_rosters`);
    schedule.set(w.week_start, w.opponent);
  }
  return { teams, ...(partner ? { partner } : {}), schedule, mine: resolveList(input.roster, snapshot, estimated, []) };
}

/**
 * Issue #226: the weeks of a trade against real teams. `mk` builds a week against the given rosters. Your weeks: the opponent on
 * your schedule, else every other team. The other team's: every team but theirs, yours included (rosters as they are today).
 */
export function realWeeks(input: AnalyzeInput, snapshot: Snapshot, estimated: Map<number, Entry>, mk: Mk): { you: Mk; real: ReturnType<typeof realTeams>; them: Mk; meta: Map<string, { games: Record<string, number> | null; p?: { end: string; weeks: number } }> } | undefined {
  const real = realTeams(input, snapshot, estimated);
  if (!real) return undefined;
  const all = [...real.teams.values()];
  const others = [...real.teams].filter(([n]) => n !== real.partner).map(([, r]) => r).concat([real.mine]);
  const meta = new Map<string, { games: Record<string, number> | null; p?: { end: string; weeks: number } }>();
  const you: Mk = (s, g, p) => {
    if (s) meta.set(s, { games: g, ...(p ? { p } : {}) });
    const o = s ? real.schedule.get(s) : undefined;
    return mk(s, g, p, o ? [real.teams.get(o)!] : all);
  };
  return { you, them: (s, g, p) => mk(s, g, p, others), real, meta };
}

/** Issue #226: the real-opponent part of a trade's move setup, from the weeks already built with `realWeeks(...).you`. */
export function realSetup(input: AnalyzeInput, snapshot: Snapshot, rw: NonNullable<ReturnType<typeof realWeeks>>, mk: Mk, env: MoveEnv, season: SeasonSetup | undefined, scheduled: PeriodWeek[]): RealSetup {
  const real = rw.real!;
  const partnerEnv: MoveEnv = { ...env, weeks: scheduled.length > 0 ? scheduled.map((w) => rw.them(w.start, w.games, w)) : [rw.them(null, null)] };
  const partnerSeason = season ? seasonSetup(input, snapshot, partnerEnv, rw.them)?.env : undefined;
  const meets = new Set([...real.schedule].filter(([, o]) => o === real.partner).map(([w]) => w));
  // Issue #245: the partner's roster after the trade, read the same way as the roster your weeks meet before it (players on an
  // injured-list slot count for nothing, rosters as they are today). The caller's roster reads injured-list players as back, so
  // using it as is made the partner stronger in that week whatever the trade, and every swap looked worse at full length.
  const base = real.partner ? real.teams.get(real.partner) ?? [] : [];
  const baseIds = new Set(base.map((p) => p.id));
  const mineById = new Map(real.mine.map((p) => [p.id, p]));
  const aligned = (next: Entry[]): Entry[] => {
    const ids = new Set(next.map((p) => p.id));
    return base.filter((p) => ids.has(p.id)).concat(next.flatMap((p) => (baseIds.has(p.id) || !mineById.has(p.id) ? [] : [mineById.get(p.id)!])));
  };
  const swap = (e: MoveEnv, next: Entry[]): MoveEnv => ({ ...e, weeks: e.weeks.map((w) => {
    if (!w.start || !meets.has(w.start)) return w;
    const m = rw.meta.get(w.start);
    return m ? mk(w.start, m.games, m.p, [aligned(next)]) : w;
  }) });
  return {
    // "schedule" only when a week counted meets a scheduled opponent.
    basis: (season ? season.weeksUsed : env.weeks.map((w) => w.start ?? "")).some((w) => real.schedule.has(w)) ? "schedule" : "league_average", partnerEnv, ...(partnerSeason ? { partnerSeason } : {}),
    ...(meets.size > 0 ? { after: (next: Entry[]) => ({ env: swap(env, next), ...(season ? { season: swap(season.env, next) } : {}) }) } : {}),
  };
}

/** Issue #226: the assumption line for a trade against real teams (replaces the typical-opponents one). */
export function realOpponentsNote(rw: NonNullable<ReturnType<typeof realWeeks>>, weeksUsed: string[]): string {
  const real = rw.real!, n = real.teams.size;
  const met = weeksUsed.filter((w) => real.schedule.has(w)).length;
  return (met > 0
    ? `Your side is judged against your real opponent each week from your league's schedule (${met} of ${weeksUsed.length} week(s)${met < weeksUsed.length ? "; the rest against the average of the league's other " + n + " teams" : ""}).`
    : `Your side is judged against the average of the league's other ${n} teams (${real.schedule.size ? "the remaining schedule sent meets none of these weeks" : "no remaining schedule was sent"}).`) +
    ` The other team's side against the average of every team but theirs, yours included. Every roster as it is today (players on an injured-list slot count for nothing; no other trades, adds or drops modelled); in a week you face the trade partner, they have their roster after the trade.`;
}

export interface SeasonSetup { env: MoveEnv; weeksUsed: string[]; scheduleIncomplete: boolean; note: string; /** Issue #225: first and last day the headline covers (from the next week to the end of the regular season). */ span: { start: string; end: string } }

/**
 * Trades are scored over the rest of the regular season (issue #39) when the data has a day-by-day schedule: every week from
 * this one to the last scheduled day, each simulated with `mk`. The simulation budget of the near-term horizon is spread over
 * those weeks (at least 300 simulated weeks each), so a score costs about the same. Common random numbers (one seed) keep the
 * difference between two rosters steady.
 */
export function seasonSetup(
  input: AnalyzeInput, snapshot: Snapshot, near: MoveEnv, mk: (start: string, games: Record<string, number>, p?: { end: string; weeks: number }) => WeekEnv,
  assumptions?: string[],
): SeasonSetup | undefined {
  if (!input.trade || input.trade.horizon === "weeks") return undefined;
  const first = mondayOf(snapshot.generated_at);
  // Issue #83: never past the fantasy season's last day.
  // Issue #225: regular season only (playoff weeks left out).
  const list = beforePlayoffs(input, untilSeasonEnd(input, movePeriods(input, seasonWeeks(snapshot, movePeriods(input, [], first).first), first).list));
  if (list.length === 0) return undefined;
  const end = seasonEndOf(input);
  const pf = input.league.playoffs?.first_week;
  // Issue #66: say so when the schedule stops before the regular season does, and never let the headline cover fewer matchups
  // than `next_weeks` (the headline is then the next weeks).
  const short = list.length < near.weeks.length;
  const lastWeek = pf ? addDays(mondayOf(pf), -7) : mondayOf(end ?? regularSeasonEnd(snapshot));
  const seasonLeft = Math.max(1, Math.round((Date.parse(lastWeek + "T00:00:00Z") - Date.parse(list[0]!.start + "T00:00:00Z")) / (7 * 86400000)) + 1);
  const scored = short ? near.weeks.reduce((a, w) => a + (w.periodWeeks ?? 1), 0) : Math.round(list.reduce((a, w) => a + (w.weeks ?? 1), 0));
  if (scored < seasonLeft) assumptions?.unshift(`WARNING: Only ${scored} of ${seasonLeft} weeks scored: schedule missing after ${shortDate(scheduleEnd(snapshot))}.`);
  if (!end && !pf) assumptions?.push(`Rest of season counted to the NBA season end, ${shortDate(regularSeasonEnd(snapshot))}.`);
  if (short) return undefined;
  const sims = Math.max(300, Math.ceil((near.simWeeks * near.weeks.length) / list.length));
  // The search's quick screening pass gets the near-term screening budget spread the same way.
  const quickWeeks = Math.max(100, Math.ceil((Math.min(near.simWeeks, 2000) * near.weeks.length) / list.length));
  const weeks = list.map((w) => mk(w.start, w.games, w));
  const tbd = list.filter((w) => (w.tbd_slots ?? 0) > 0);
  const merged = list.filter((w) => w.weeks !== 1);
  const note = (merged.length ? `Matchup periods longer than a week (${merged.map((w) => `${w.start} to ${w.end}`).join(", ")}) count as one matchup each, with all their games and the luck scaled for their length. ` : "") +
    `Headline numbers are per week: the average week win chance over the ${list.length} matchup(s) of the ${pf ? "fantasy regular season" : end ? "fantasy season" : "NBA regular season"} left from the next week, ${shortDate(list[0]!.start)} to ${shortDate(list[list.length - 1]!.end)} (the week under way is left out${pf ? `, and so are the fantasy playoffs from ${shortDate(pf)}` : ""}), each week with its real games from the day-by-day schedule; ${sims} simulated weeks each with a fixed seed. ` +
    `\`next_weeks\` gives the same for the next ${near.weeks.length} week(s) only.` +
    (tbd.length ? ` WARNING: ${tbd.length} of those weeks still have "TBD" game slots, so some teams' game counts may be too low.` : "");
  return { env: { ...near, weeks, simWeeks: sims, quickWeeks }, weeksUsed: list.map((w) => w.start), scheduleIncomplete: tbd.length > 0, note, span: { start: list[0]!.start, end: list[list.length - 1]!.end } };
}

/**
 * Issue #52: with the rest-of-season headline, the near-term line ("Averaged over 2 week(s) starting ...") would contradict the
 * numbers. It is replaced by one line that names both horizons: the headline's and `next_weeks`'.
 */
export function horizonWording(assumptions: string[], season: SeasonSetup | undefined): void {
  if (!season) return;
  const i = assumptions.findIndex((a) => a.startsWith("Averaged over "));
  const m = i >= 0 ? /^Averaged over (\d+) week\(s\) starting (\S+), counting/.exec(assumptions[i]!) : null;
  if (!m) return;
  const w = season.weeksUsed;
  assumptions[i] = `Two horizons, each counting every player's real games from the NBA schedule: the headline numbers are per week over the rest of the regular season (${w.length} matchup(s), ${shortDate(season.span.start)} to ${shortDate(season.span.end)}); \`next_weeks\` covers the next ${m[1]} week(s) starting ${m[2]}.`;
}

/**
 * Issue #72: what an open roster spot is worth: a streaming spot, the average of the top 5 free agents with 1.33 times their games.
 * The free agents are the waiver `candidates` when the request has at least 5 (fewer are the players asked about, not the
 * free-agent market), otherwise the best players in the data past what a league
 * of this size rosters (teams x roster spots), leaving out every player named on a roster in the request. `trade`: daily-lock
 * leagues only (elsewhere the spot cannot be streamed within the week, so it stays a replacement-level player). `waiver`: the
 * top-5 average without the 1.33, for the roster's real open spots (`roster_spots` minus active players).
 */
export function openSpotValue(input: AnalyzeInput, snapshot: Snapshot, pool: Entry[], estimated: Map<number, Entry>): { trade: Entry; waiver: Entry } {
  const { teams, roster_spots } = input.league;
  const replacement = pool[teams * roster_spots - 1]!;
  const idOf = (n: string) => { const h = resolvePlayer(n, snapshot.players); return h.status === "matched" ? h.player.id : undefined; };
  const named = new Set([...input.roster, ...(input.trade?.other_roster ?? []), ...(input.matchup?.opponent ?? [])].map((r) => idOf(r.name)).filter((x): x is number => x !== undefined));
  const cands = (input.waiver?.candidates ?? []).map((c) => idOf(c.name)).filter((x): x is number => x !== undefined && !named.has(x)).map((id) => estimated.get(id)).filter((e): e is Entry => Boolean(e));
  const fas = cands.length >= STREAM_SPOT.players ? cands : poolFreeAgents(pool, teams * roster_spots, named);
  return {
    // The 1.33 is the extra games streaming gets in a daily-lock league; a weekly-lock league keeps the replacement-level player.
    trade: input.league.lineup_lock === "daily" ? streamingSpot(fas, replacement) : replacement,
    // A waiver add is itself one of the players who would stream the spot, so the spot is the plain top-5 average.
    waiver: streamingSpot(fas, replacement, 1),
  };
}

/**
 * Issue #213 (Daniel's decision): with the leaguemates' rosters read (`league_rosters`), moves are scored against those real
 * teams, not simulated drafts. Each roster's players as valued here; players in an IL slot or out for the season are left out.
 * Undefined without at least one roster with a matched player.
 */
export function leaguemateRosters(input: AnalyzeInput, estimated: Map<number, Entry>, snapshot: Snapshot): Entry[][] | undefined {
  const out: Entry[][] = [];
  for (const t of input.league_rosters ?? []) {
    const r: Entry[] = [];
    for (const p of t.roster) {
      if (p.status === "IL" || (outForSeason(p.injury) && !p.return_date)) continue;
      const h = resolvePlayer(p.name, snapshot.players);
      const e = h.status === "matched" ? estimated.get(h.player.id) : undefined;
      if (e) r.push(e);
    }
    if (r.length) out.push(r);
  }
  return out.length ? out : undefined;
}
/** Issue #213: the opponents sentence of the move assumptions. */
export const opponentsText = (real: number | undefined, typical: string) =>
  real ? `against your ${real} leaguemates' real rosters (each week's opponent one of them, equally likely; positions ignored for them)` : `against typical opponents (${typical})`;

/** The weeks, schedule, typical opponents and replacement player shared by the waiver and trade tools. */
export function moveSetup(
  input: AnalyzeInput, common: { lineup_slots?: number; horizon_weeks?: number; weeks?: number },
  snapshot: Snapshot, reference: string, currentSeason: string, baseline: ReturnType<typeof buildBaseline>, basisHorizon: Horizon,
): MoveSetup {
  const { teams, roster_spots } = input.league;
  const { slots, slotList } = lineupSetting(input, common.lineup_slots);
  const horizon = Math.max(1, Math.min(4, common.horizon_weeks ?? 2));
  const simWeeks = common.weeks ?? 6000;
  const estimated = estimatePlayers(snapshot, reference, currentSeason, baseline, basisHorizon);
  const pool = [...estimated.values()].sort((a, b) => b.value - a.value);
  if (pool.length < teams * roster_spots) throw new Error(`snapshot has only ${pool.length} players; need at least ${teams * roster_spots}`);
  const replacement = pool[teams * roster_spots - 1]!;
  const { trade: openSpot, waiver: waiverSpot } = openSpotValue(input, snapshot, pool, estimated);

  const scheduled = beforePlayoffs(input, untilSeasonEnd(input, movePeriods(input, scheduleWeeks(snapshot), mondayOf(snapshot.generated_at)).list)).slice(0, horizon);
  const assumptions: string[] = [formNote(basisHorizon, splitsFor(snapshot.recent, currentSeason))];
  const seed = input.seed ?? 1;
  const useDaily = dailyMoves(input, snapshot, scheduled, assumptions);
  const real = leaguemateRosters(input, estimated, snapshot);
  // `p`: a matchup period longer than a week (issue #43): its last day and length, for the days, games and luck.
  // Issue #226: `rosters`: real teams to play against, instead of typical opponents from simulated drafts.
  const mk: Mk = (start, games, p, rosters) => {
    const long = p && p.weeks !== 1 ? p : undefined;
    const gamesFor = (team?: string) => (games && team ? (games[team] ?? 0) : DEFAULT_WEEK_GAMES);
    const gamesOf = (e: Entry) => (e.avail && start && games ? gamesWithAvailability(snapshot, e.team, start, gamesFor(e.team), e.avail, long?.end).games : gamesFor(e.team));
    const daily = useDaily ? moveDays(snapshot, start, gamesFor, long ? Math.round(long.weeks * 7) : 7) : undefined;
    return { start, gamesFor, gamesOf, ...(long ? { periodWeeks: long.weeks } : {}), opponents: typicalOpponents(pool, { teams, rosterSpots: roster_spots }, slots, gamesFor, { leagues: 150, seed, ...(daily ? { daily: opponentDays(daily) } : {}), ...(rosters ?? real ? { rosters: rosters ?? real } : {}) }), ...(daily ? { daily } : {}) };
  };
  const rw = realWeeks(input, snapshot, estimated, mk);
  const mkYou: Mk = rw ? rw.you : mk;
  const weeks = scheduled.length > 0 ? scheduled.map((w) => mkYou(w.start, w.games, w)) : [mkYou(null, null)];
  const gamesSource = scheduled.length > 0 ? "schedule" : "assumed";
  for (const w of scheduled) if (w.tbd_slots) assumptions.push(`WARNING: ${w.tbd_slots} game slot(s) in the ${w.weeks !== 1 ? `matchup period ${w.start} to ${w.end}` : `week of ${w.start}`} are still "TBD" in the NBA schedule, so some teams' game counts may be too low.${w.weeks !== 1 ? " They are counted for nobody: no player gets a game for them." : ""}`);
  assumptions.push(
    gamesSource === "schedule"
      ? `Averaged over ${weeks.length} week(s) starting ${weeks[0]!.start}, counting each player's real games from the NBA schedule.`
      : `No schedule in the data, so every player gets an average week of ${DEFAULT_WEEK_GAMES} games.`,
    `Each score is a weekly win chance ${rw ? "against real teams (below)" : opponentsText(real?.length, `${weeks[0]!.opponents.length} teams from simulated ${teams}-team drafts, positions ignored for them`)}, ${simWeeks} simulated weeks with a fixed seed. ` +
      `A move is scored by re-running the same weeks with the roster changed, so the difference is the move's effect. Injuries, rest days and lineup moves during the week are not modelled (except an injury status read from the league page, below). An empty lineup spot is filled by a replacement-level player.` +
      (slotList ? ` Your lineup uses the league's slots (${slotList.join(" ")}); each week the best-fitting lineup is used.` : ""),
  );
  periodsNote(assumptions, scheduled);
  if (useDaily) dailyWording(assumptions, slots, slotList);
  const each = formatOf(input.league).each;
  const env: MoveEnv = { slots, ...(slotList ? { slotList } : {}), weeks, simWeeks, seed, replacement, ...(useDaily ? { rosterSpots: roster_spots } : {}), ...(each ? { eachCategory: each } : {}) };
  const season = seasonSetup(input, snapshot, env, mkYou, assumptions);
  horizonWording(assumptions, season);
  const realSt = rw ? realSetup(input, snapshot, rw, mk, env, season, scheduled) : undefined;
  // The daily line's "Typical opponents are fielded the same way" is about simulated teams: with real rosters (a trade's schedule,
  // or the leaguemates read for moves, issue #213) they are the real ones.
  if (rw || real) for (let i = 0; i < assumptions.length; i++) assumptions[i] = assumptions[i]!.replace("Typical opponents are fielded the same way (positions ignored for them).", "The opponents' rosters are fielded the same way (positions ignored for them).");
  if (rw) assumptions.push(realOpponentsNote(rw, season ? season.weeksUsed : weeks.map((w) => w.start ?? "")));
  return { env, openSpot, waiverSpot, ...(season ? { season } : {}), ...(realSt ? { real: realSt } : {}), ...(real && !rw ? { leaguemates: real.length } : {}), estimated, weeksUsed: weeks.map((w) => w.start ?? "assumed"), gamesSource, scheduleIncomplete: scheduled.some((w) => (w.tbd_slots ?? 0) > 0), assumptions, ...(scheduled[0] && scheduled[0].weeks !== 1 ? { firstPeriod: { start: scheduled[0].start, end: scheduled[0].end } } : {}) };
}

/**
 * Daily-lock league (#40): score moves day by day when every week used has a day-by-day schedule. Otherwise the weekly model,
 * and a note says why. Weekly-lock leagues and leagues that do not say how they lock are scored weekly, as before.
 */
export function dailyMoves(input: AnalyzeInput, snapshot: Snapshot, scheduled: { start: string; games: Record<string, number> }[], assumptions: string[]): boolean {
  if (input.league.lineup_lock !== "daily") return false;
  const ok = scheduled.length > 0 && scheduled.every((w) => moveDays(snapshot, w.start, (t) => (t ? (w.games[t] ?? 0) : 0)));
  if (!ok) assumptions.push(DAILY_FALLBACK_NOTE);
  return ok;
}
/** The move assumptions as they read in a daily-lock league: lineup moves within the week are modelled, day by day. */
export function dailyWording(assumptions: string[], slots: number, slotList?: string[]): void {
  for (let i = 0; i < assumptions.length; i++)
    assumptions[i] = assumptions[i]!
      .replace("Injuries, rest days and lineup moves during the week are not modelled", "Injuries and rest days are not modelled")
      .replace("each week the best-fitting lineup is used.", "each day the best-fitting lineup among the players who play is used.");
  assumptions.push(DAILY_MOVES_NOTE(slots, slotList));
}

export interface ResolveCtx { asOf: string; ramp?: { games: number; share: number } | false; notes: string[]; /** Issue #56: a matchup period longer than a week. */ period?: { start: string; end: string };
  /**
   * Issue #61 (trades): players marked IL are kept, out until their return date (an IL player with no date is OUT with no return
   * date, scored both ways as in #52), and flagged `il`. A player out for the season stays left out. Absent: IL players are left out.
   */
  ilBack?: boolean }

export function resolveList(
  list: PlayerRef[], snapshot: Snapshot, estimated: Map<number, Entry>, names: NameResult[], suffix = "", ctx?: ResolveCtx,
): Entry[] {
  const out: Entry[] = [];
  for (const r of list) {
    const hit = resolvePlayer(r.name, snapshot.players);
    if (hit.status === "matched") {
      names.push({ input: r.name + suffix, status: "matched", matched: hit.player.name });
      const e = estimated.get(hit.player.id);
      const il = r.status === "IL";
      if (e && (!il || (ctx?.ilBack && !(outForSeason(r.injury) && !r.return_date)))) {
        const positions = parsePositions(r.positions);
        let avail: Entry["avail"];
        if (ctx) {
          const h = availabilityFromHost(il && !r.injury ? "OUT" : r.injury, r.return_date, ctx.asOf, ctx.ramp === false ? null : (ctx.ramp ?? DEFAULT_RAMP), ctx.period);
          avail = h.av;
          // A player listed twice (the other roster and the trade's get list) is noted once.
          if (h.flag && !ctx.notes.includes(`${hit.player.name}: ${h.flag}`)) ctx.notes.push(`${hit.player.name}: ${h.flag}`);
        }
        // Issue #197: a Yahoo-doubtful player is halved in this week's matchup only (sideutil.ts). Here (trades, waivers, the outlook, the
        // team check) the roster is valued for the rest of the season, and doubtful usually means one game: he counts as he normally does.
        out.push(positions || avail || il ? { ...e, ...(positions ? { positions } : {}), ...(avail ? { avail } : {}), ...(il ? { il: true } : {}) } : e);
      }
    } else names.push(unmatchedName(r.name + suffix, hit));
  }
  return out;
}

export const pct1 = (x: number) => Math.round(x * 1000) / 10;
const catDelta = (d: Record<string, number>): MoveCategoryDelta => Object.fromEntries(Object.keys(d).map((c) => [c, pct1(d[c]!)]));
const sideOf = (r: TradeResult, punted?: string[]): TradeSide => ({ ...side(r.before, r.after, r.delta, r.categoryDelta, r.emptySlots, r.pointsDelta, punted), ...(r.rosterRule ? { roster_rule: r.rosterRule } : {}), ...(r.onReturn ? { on_return: r.onReturn } : {}) });
/** Each category's change in expected categories won (win chance plus tie value x tie chance), rounded: they add up to the headline change. */
export const eachCatDelta = (a: Score, b: Score, tieValue: number): MoveCategoryDelta => {
  const x = categoryScores(a.categories, a.ties, tieValue), y = categoryScores(b.categories, b.ties, tieValue);
  return Object.fromEntries(Object.keys(x).map((c) => [c, r2(x[c]! - y[c]!)]));
};
/** Issue #98: expected categories won a week over the categories not punted (win chance plus tie value x tie chance). */
export const keptScore = (x: Score, punted: string[]): number => {
  if (!x.each) return 0;
  const s = categoryScores(x.categories, x.ties, x.each.tieValue);
  return Object.keys(s).filter((c) => !punted.includes(c)).reduce((t, c) => t + s[c]!, 0);
};
export const eachPuntFit = (b: Score, a: Score, punted: string[]): EachPuntFit => {
  const kept = Object.keys(a.categories).filter((c) => !punted.includes(c)).length;
  const x = keptScore(b, punted), y = keptScore(a, punted);
  return { punted, kept, before_expected_categories: r2(x), after_expected_categories: r2(y), delta_categories: r2(y - x) };
};
/** Issue #218: each category's chance to win before → after, whole percent (the card shows these, not a bare change). */
const catPct = (b: Score, a: Score): { categories_pct?: Record<string, [number, number]> } => {
  const k = Object.keys(a.categories ?? {}).filter((c) => b.categories?.[c] !== undefined);
  return k.length ? { categories_pct: Object.fromEntries(k.map((c) => [c, [Math.round(b.categories[c]! * 100), Math.round(a.categories[c]! * 100)] as [number, number]])) } : {};
};
const side = (b: Score, a: Score, delta: number, cd: Record<string, number>, empty: string[] = [], pointsDelta?: number, punted?: string[]): TradeSide => ({
  before_week_win_pct: Math.round(b.weekWin * 100), after_week_win_pct: Math.round(a.weekWin * 100), delta_points: pct1(a.each ? a.weekWin - b.weekWin : delta),
  ...(a.each && b.each ? { before_expected_categories: r2(b.each.score), after_expected_categories: r2(a.each.score), delta_categories: r2(delta), categories_delta: eachCatDelta(a, b, a.each.tieValue) } : {}),
  ...(pointsDelta !== undefined ? { expected_week_points_delta: Math.round(pointsDelta * 10) / 10 } : { categories_delta_points: catDelta(cd), ...catPct(b, a) }),
  ...(empty.length ? { empty_slots: empty } : {}),
  ...(punted && a.each && b.each ? { each_punt_fit: eachPuntFit(b, a, punted) } : {}),
  ...(punted && b.puntWeekWin !== undefined && a.puntWeekWin !== undefined ? {
    punt_fit: {
      punted, before_week_win_pct: Math.round(b.puntWeekWin * 100), after_week_win_pct: Math.round(a.puntWeekWin * 100),
      delta_points: pct1(a.puntWeekWin - b.puntWeekWin), categories_delta_points: unpunted(catDelta(cd), punted),
    },
  } : {}),
});
const unpunted = (d: MoveCategoryDelta, punted: string[]): MoveCategoryDelta => Object.fromEntries(Object.entries(d).filter(([c]) => !punted.includes(c)));

/**
 * The user's stated punt categories as this league's codes (issue #38). Host names are accepted ("Free throw
 * percentage" -> FT%). Refused, in plain words: in a points league (no categories), unknown names (named), a category
 * the league does not score, and every category at once. Undefined or empty: no punt.
 */
export function parsePunt(punt: unknown, codes: readonly string[], pointsLeague = false): string[] | undefined {
  if (punt === undefined || punt === null) return undefined;
  if (!Array.isArray(punt) || punt.some((x) => typeof x !== "string")) throw new Error('punt must be a list of category names, for example ["FT%", "TO"]');
  if (pointsLeague) throw new Error("This is a points league: there are no categories to punt, so punt is not accepted. Leave it out; moves are scored on expected fantasy points.");
  if (punt.length === 0) return undefined;
  const unknown = punt.filter((n) => !categoryCode(n));
  if (unknown.length) throw new Error(`punt: unknown categor${unknown.length === 1 ? "y" : "ies"} ${unknown.join(", ")}. This league's categories: ${codes.join(" ")}.`);
  const mapped = [...new Set(punt.map((n) => categoryCode(n)!))];
  const notIn = mapped.filter((c) => !codes.includes(c));
  if (notIn.length) throw new Error(`punt: ${notIn.join(", ")} ${notIn.length === 1 ? "is" : "are"} not one of this league's categories (${codes.join(" ")}).`);
  if (mapped.length >= codes.length) throw new Error("punt names every category of this league: nothing would be left to win. Punt only the categories you have chosen to give up.");
  return codes.filter((c) => mapped.includes(c));
}
/** Each-category leagues (issue #51): a stated punt changes nothing in the ranking; it is a category you expect to lose. */
/** Issue #68. */
/** ANA-273: live moves the streaming plan is built from (the best this matchup, each raising it). */
export const PLAN_MOVES = 6;
/** ANA-273: other drops tried beside the horizon's drop for this matchup's number. */
export const LIVE_DROP_ALTERNATIVES = 2;
export const PARTIAL_PLAN = "The streaming plan over these moves was skipped: the time allowed ran out.";

/**
 * ANA-273: roster players who could be dropped instead of `drop` for this matchup: not the add, valued within DROP_MARGIN of
 * `drop` (so the weeks after lose little), lowest value first, at most LIVE_DROP_ALTERNATIVES.
 */
export function liveDropAlternatives(roster: { id: number; name: string; value: number }[], add: { id: number }, drop: { id: number; value: number }): string[] {
  return roster.filter((p) => p.id !== drop.id && p.id !== add.id && p.value <= drop.value + DROP_MARGIN)
    .sort((a, b) => a.value - b.value).slice(0, LIVE_DROP_ALTERNATIVES).map((p) => p.name);
}

export const LIVE_WAIVER_NOTE = "Two numbers per move, never blended: `this_matchup` is this matchup on the live score (the streaming plan's number for the same move, games from as_of only); the other numbers cover the weeks after this matchup, against typical opponents.";
/** The live note with the leaguemates' real rosters read (issue #213): the weeks after are scored against them, not typical teams. */
export const liveWaiverNote = (leaguemates: number | undefined) =>
  leaguemates ? LIVE_WAIVER_NOTE.replace("against typical opponents.", `against your ${leaguemates} leaguemates' real rosters.`) : LIVE_WAIVER_NOTE;
export const EACH_PUNT_NOTE = "Your stated punt (issue #98): a punted category is one you have chosen to stop valuing, so beside each overall change (every category, which ranks the moves) `each_punt_fit` gives expected categories won a week over the kept categories only, and its change. This is your stated strategy, not a finding.";
const puntNote = (punted: string[]): string =>
  `Punt fit uses the categories you stated you punt (${punted.join(", ")}): they are counted as lost every week, and per-category changes list only the others. This is your stated strategy, not a finding. The overall numbers above it do not change.`;

function runWaiver(input: AnalyzeInput, snapshot: Snapshot, reference: string, currentSeason: string, baseline: ReturnType<typeof buildBaseline>, status?: CategoryStatus[], live?: LiveWaiver): WaiverOutput {
  const w = input.waiver!;
  checkWaiverCandidates(w);
  // Issue #68: live, the waiver's own numbers cover the weeks after this matchup (this matchup's number comes from `live`).
  const snap = live ? afterMatchup(snapshot, live.periodEnd) : snapshot;
  // Issue #105: the rest-of-season drop guard for the group of adds, on the weeks after the waiver horizon.
  const rosGuard: WaiverGuard = (end, ids) => {
    const g = { lineup_slots: w.lineup_slots, horizon_weeks: 2, weeks: DROP_COST_WEEKS };
    const ros = moveSetup({ ...input, waiver: g, trade: undefined }, g, afterMatchup(snapshot, end), reference, currentSeason, baseline, "rest_of_season");
    return dropGuard(ros.env, resolveList(input.roster, snapshot, ros.estimated, []).filter((p) => ids.has(p.id)), ros.estimated, weeksAfter(snapshot, end, input.league.season_end));
  };
  return waiverWith(input, snapshot, moveSetup(input, w, snap, reference, currentSeason, baseline, input.basis_horizon ?? "pickup"), status, live, rosGuard);
}

/**
 * Issue #68: the live waiver, when the matchup ran with a counted live score and a daily section (a daily-lock league with a
 * schedule). `score` re-runs that matchup with one move as the only streaming option.
 */
export function liveWaiverOf(input: AnalyzeInput, m: { so_far_counted: boolean; daily?: DailyOutput; week_start: string | null; matchup_period?: { end: string } }, score: LiveWaiver["score"], plan?: LiveWaiver["plan"]): LiveWaiver | undefined {
  const base = liveBaseline(m.daily, input.matchup?.opponent_name);
  if (!m.so_far_counted || !base || !m.week_start || input.league.lineup_lock === "weekly") return undefined;
  return { periodEnd: m.matchup_period?.end ?? addDays(m.week_start, 6), baseline: base, score, ...(plan ? { plan } : {}) };
}

const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10 > 3 ? 0 : n % 10]}`;
const MODEL_LIMIT = "This model counts a bench player as sitting all week; it does not model days when starters are off, so any value he would give on those days is not counted.";

/** Plain-words description of a candidate the ranking did not score. Wording and output fields only: the ranking is unchanged. */
const DAILY_LIMIT = "In this daily league there is no fixed starter/bench line: each day the players placed in the counted slots count, and he is credited on every day he would be placed in one.";

export function explainUnranked(u: { add: { name: string; value: number }; reason: NotRanked["reason"]; drop?: { name: string; value: number } | null; empty_slots?: string[] }, roster: { id?: number; name: string; value: number }[], slots: number, daily = false): NotRanked {
  const base = { add: u.add.name, reason: u.reason, label: "not counted by this model" as const, lineup_slots: slots };
  if (u.reason === "below-top") {
    return { ...base, explanation: `${u.add.name} would help, but less than the moves listed; ask for a longer list to see him.` };
  }
  if (u.reason === "drop-helps" && u.drop) {
    return { ...base, would_replace: u.drop.name, explanation: `Swapping ${u.add.name} for ${u.drop.name} helps, but only because ${u.drop.name} is removed: dropping him with nobody added does as well or better, so ${u.add.name} himself adds nothing.` };
  }
  if (u.reason === "breaks-slot") {
    const e = u.empty_slots ?? [];
    return { ...base, empty_slots: e, explanation: `Not recommended: every drop that makes room for ${u.add.name} would leave your ${e.join(", ")} slot${e.length === 1 ? "" : "s"} with nobody eligible. Your league requires those slots to be filled.` };
  }
  const size = roster.length + 1;
  const rank = 1 + roster.filter((p) => p.value > u.add.value).length;
  const r = { ...base, rank_if_added: rank, roster_size_with_add: size };
  if (daily) {
    const by = `He would rank ${ord(rank)} of ${size} on your roster by production.`;
    if (u.reason === "bench-only") return { ...r, explanation: `${by} On none of the days modelled would he be placed in one of your ${slots} counted slots: every day he plays, players ahead of him fill them. ${DAILY_LIMIT}` };
    if (u.drop === null) return { ...r, explanation: `${by} He would fit on an open roster spot with nobody dropped, but that spot is already counted at the average of the top 5 free agents, and the days he would be placed in a counted slot are not above that. ${DAILY_LIMIT}` };
    return { ...r, would_replace: u.drop!.name, explanation: `${by} Swapping him for ${u.drop!.name}, the player he would most plausibly replace, does not improve your weekly win chance: what he adds on the days he would be placed in a counted slot is not above what you give up. ${DAILY_LIMIT}` };
  }
  if (u.reason === "bench-only") {
    return { ...r, explanation: `He would rank ${ord(rank)} of ${size} on your roster by weekly production, outside your ${slots} counted lineup spots, so this model counts him as a bench player. ${MODEL_LIMIT}` };
  }
  if (u.drop === null) return { ...r, explanation: `He would fit on an open roster spot with nobody dropped, but that spot is already counted at the average of the top 5 free agents, and in this model he is not above that. ${MODEL_LIMIT}` };
  const drop = u.drop!;
  const dropRank = 1 + roster.filter((p) => p.value > drop.value).length + (u.add.value > drop.value ? 1 : 0);
  return { ...r, would_replace: drop.name, would_replace_rank: dropRank, explanation: `He would rank ${ord(rank)} of ${size} by weekly production. The player he would most plausibly replace, ${drop.name}, ranks ${ord(dropRank)}; in this model the swap does not improve your weekly win chance (his counted production is not above what you give up). ${MODEL_LIMIT}` };
}

/**
 * Issue #58: the injured list for a streaming move. `slots` and `used` (players marked IL); `eligible`: ids of active roster
 * players whose host status lets them into an IL slot (`league.il_eligible_statuses`, as the league card read them; none when not given).
 */
export function injuredList(input: AnalyzeInput, snapshot: Snapshot): IlInfo {
  const eligible = new Set<number>();
  for (const r of input.roster) {
    if (r.status === "IL" || !ilEligible(r.injury, input.league.il_eligible_statuses)) continue;
    const h = resolvePlayer(r.name, snapshot.players);
    if (h.status === "matched") eligible.add(h.player.id);
  }
  return { slots: input.league.il_slots ?? 0, used: input.roster.filter((r) => r.status === "IL").length, eligible, known: input.league.il_slots !== undefined };
}

/**
 * Players the league lets into an injured-list slot (their host status is one of `il_eligible_statuses`) move there while IL
 * slots are open, which frees their roster spots (grilling Q9: the league's own settings decide who is eligible).
 * Issue #82: a player in an IL slot whose status is given and no longer IL-eligible must come back to an active spot (`activate`);
 * one with no status stays (an IL player with no tag is counted out). `over`: active players past `roster_spots` (the non-IL
 * count), the players to drop before the roster is legal.
 */
export function planIL(input: AnalyzeInput, ilOpenGiven?: number): { roster: PlayerRef[]; moved: string[]; openSpots: number; over: number; activate: string[] } {
  const { roster_spots, il_slots, il_eligible_statuses } = input.league;
  const hasRule = (il_eligible_statuses ?? []).length > 0;
  const activate: string[] = [];
  const back = input.roster.map((r): PlayerRef => {
    if (r.status !== "IL" || !hasRule || !r.injury?.trim() || ilEligible(r.injury, il_eligible_statuses)) return r;
    activate.push(r.name);
    const rest: PlayerRef = { ...r };
    delete rest.status;
    return rest;
  });
  const inIL = back.filter((r) => r.status === "IL").length;
  let open = ilOpenGiven ?? (il_slots !== undefined ? Math.max(0, il_slots - inIL) : 0);
  const moved: string[] = [];
  const roster = back.map((r) => {
    if (r.status !== "IL" && open > 0 && ilEligible(r.injury, il_eligible_statuses)) { open--; moved.push(r.name); return { ...r, status: "IL" as const }; }
    return r;
  });
  const active = roster.filter((r) => r.status !== "IL").length;
  return { roster, moved, openSpots: Math.max(0, roster_spots - active), over: Math.max(0, active - roster_spots), activate };
}

/** Issue #82: more active players than roster spots (after the IL moves `planIL` makes). Undefined when the roster is legal. */
export function overfull(input: AnalyzeInput): { players: number; spots: number; drop: number; activate: string[] } | undefined {
  const p = planIL(input);
  if (p.over <= 0) return undefined;
  return { players: input.league.roster_spots + p.over, spots: input.league.roster_spots, drop: p.over, activate: p.activate };
}
/** "14 players for 13 spots: drop 1 to activate Cameron Boozer." */
export const overLine = (o: { players: number; spots: number; drop: number; activate: string[] }): string =>
  `${o.players} players for ${o.spots} spots: drop ${o.drop}${o.activate.length ? ` to activate ${o.activate.join(" and ")}` : ""}.`;

/** Issue #173: every candidate is screened on a short run first, and only the best `screen_to` are measured in full. */
const screens = (w: WaiverInput) => w.screen_to !== undefined && Number.isInteger(w.screen_to) && w.screen_to > 0;

/** Waiver candidates: a list of at most POOL_CAP players, or the host's sorted lists (issue #48). */
export function checkWaiverCandidates(w: WaiverInput): void {
  if (w.candidate_lists !== undefined) return;
  if (!Array.isArray(w.candidates) || w.candidates.length === 0) throw new Error("waiver.candidates must list at least one available player");
  if (w.candidates.length > POOL_CAP) throw new Error(`waiver.candidates has more than ${POOL_CAP} players; send the best available`);
}

/** The waiver ranking for a prepared environment (shared by the nine-category and any-category paths). */
/**
 * Issue #105: the rest-of-season drop guard for `best_use_of_adds`, on the weeks after the waiver horizon ending `end`, for the
 * roster players `ids`. Built by each caller (its own rest-of-season move setup), only when a group move drops someone.
 */
export type WaiverGuard = (end: string, ids: Set<number>) => DropGuard;

/** The last day of a move environment's horizon (its last period's start plus its length); undefined without a schedule. */
const horizonEnd = (env: MoveEnv): string | undefined => {
  const last = env.weeks[env.weeks.length - 1];
  return last?.start ? addDays(last.start, Math.round(7 * (last.periodWeeks ?? 1)) - 1) : undefined;
};

export function waiverWith(input: AnalyzeInput, snapshot: Snapshot, st: MoveSetup, status?: CategoryStatus[], live?: LiveWaiver, rosGuard?: WaiverGuard): WaiverOutput {
  const w = input.waiver!;
  const names: NameResult[] = [];
  const notes: string[] = [];
  const asOf = asOfOf(input, snapshot);
  const plan = planIL(input, w.il_open);
  const ctx: ResolveCtx = { asOf, ramp: input.ramp, notes, ...(st.firstPeriod ? { period: st.firstPeriod } : {}) };
  let roster = resolveList(plan.roster, snapshot, st.estimated, names, "", ctx);
  const mine = new Set(roster.map((p) => p.id));
  const avail = resolveAvailability(input.availability, snapshot.players);
  const w0first = st.env.weeks[0]!;
  // The candidates: as sent, or built from the host's sorted lists (issue #48), preferring games in the first period.
  let candList: PoolCandidate[] = w.candidates ?? [];
  let poolInfo: PoolInfo | undefined;
  if (w.candidate_lists) {
    const built = buildPool(w.candidate_lists, {
      targets: parseTargets(w.targets, st.env.engine?.codes ?? CATEGORIES) ?? [], exclude: avail.excludeKeys,
      // Issue #187: a screened run can afford a deeper pool.
      ...(screens(w) ? { cap: SCREENED_POOL_CAP } : {}),
      games: (c) => {
        if (!w0first.start) return undefined;
        const h = resolvePlayer(c.name, snapshot.players);
        const e = h.status === "matched" ? st.estimated.get(h.player.id) : undefined;
        return e ? w0first.gamesFor(e.team) : undefined;
      },
      // Issue #214: the merged lists are ordered by each player's blended value.
      value: (c) => {
        const h = resolvePlayer(c.name, snapshot.players);
        return h.status === "matched" ? st.estimated.get(h.player.id)?.value : undefined;
      },
    });
    candList = built.candidates;
    poolInfo = built.info;
    if (candList.length === 0) throw new Error("waiver.candidate_lists left no candidate (all tagged Out, Doubtful, excluded or without games)");
  }
  // Issue #215: a Doubtful player is never suggested; a Questionable one only with the risk stated.
  const dq = withoutDoubtful(candList);
  candList = dq.kept;
  const doubtfulSkipped = [...new Set([...(poolInfo?.doubtful ?? []), ...dq.doubtful])];
  if (candList.length === 0) throw new Error(`waiver: no candidate left to suggest (${doubtfulSkipNote(doubtfulSkipped)})`);
  const riskById = new Map<number, string>();
  for (const c of candList) {
    if (!c.injury || !taggedQuestionable(c.injury)) continue;
    const h = resolvePlayer(c.name, snapshot.players);
    if (h.status === "matched") riskById.set(h.player.id, c.injury);
  }
  const cands = resolveList(candList, snapshot, st.estimated, names, " (available)", ctx).filter((p) => !mine.has(p.id) && !avail.exclude.has(p.id))
    .map((p) => (avail.doubtful.has(p.id) ? scaleEntry(p, DOUBTFUL_SHARE) : p));
  if (roster.length === 0) throw new Error("none of the roster players could be matched");
  const extra: string[] = [];
  const slotMode = Boolean(st.env.slotList);
  const noPos = roster.filter((p) => !p.positions).map((p) => p.name);
  const checkSlots = slotMode && noPos.length === 0;
  if (slotMode && noPos.length > 0) extra.push(`WARNING: no positions were given for ${noPos.join(", ")}, so they can only fill a UTIL slot and the check that a move leaves no required slot empty is OFF. Give each player's positions from your league page.`);
  const noPosC = cands.filter((p) => !p.positions).map((p) => p.name);
  if (slotMode && noPosC.length > 0) extra.push(`WARNING: no positions were given for ${noPosC.length} available player(s) (${noPosC.slice(0, 5).join(", ")}${noPosC.length > 5 ? ", ..." : ""}): they can only fill a UTIL slot.`);
  if (plan.moved.length > 0) extra.push(`Assumed moved to your injured list (the league lets their status in, and slots are open): ${plan.moved.join(", ")}. That frees ${plan.moved.length} roster spot(s).`);
  const each = st.env.eachCategory;
  // Each-category leagues (issue #51): a punted category is simply one you expect to lose; the per-category changes show the rest.
  const punted = each ? undefined : parsePunt(w.punt, st.env.engine?.codes ?? CATEGORIES);
  const eachPunt = each ? parsePunt(w.punt, st.env.engine?.codes ?? CATEGORIES) : undefined;
  // Issue #72: each real open roster spot (`roster_spots` minus active players) is the top-5 free-agent average, without the 1.33:
  // the top 5 candidates by value when there are at least 5, else the free agents in the data.
  const spot = plan.openSpots > 0 ? (cands.length >= STREAM_SPOT.players ? streamingSpot(cands, st.env.replacement, 1) : st.waiverSpot) : undefined;
  const env = { ...st.env, openSpots: plan.openSpots, checkSlots, ...(punted ? { punt: punted } : {}), ...(spot ? { openFill: { entry: spot, count: plan.openSpots } } : {}) };
  // `roster_spots` is the non-IL count (starters plus bench). Equal to active plus IL players, it may have the IL slots in it.
  const ilCount = input.roster.filter((r) => r.status === "IL").length;
  if (input.league.il_slots !== undefined && ilCount > 0 && input.league.roster_spots === input.roster.length) extra.unshift(PHANTOM_SPOTS);
  // Issue #82: more active players than roster spots: the forced drop first (cheapest first), every other move on the legal roster.
  let forced: WaiverOutput["forced_drop"];
  if (plan.over > 0) {
    const f = rankForcedDrops(roster, plan.over, env);
    const o = { players: input.league.roster_spots + plan.over, spots: input.league.roster_spots, drop: plan.over, activate: plan.activate };
    const gone = new Set(f.drops.map((p) => p.id));
    forced = {
      ...o, line: overLine(o), dropped: f.drops.map((p) => p.name),
      options: f.options.slice(0, FORCED_OPTIONS).map((x) => ({ drop: x.drop.name, delta_points: pct1(x.after.weekWin - f.reference.weekWin), ...(x.after.each && f.reference.each ? { delta_categories: r2(x.cost) } : {}) })),
    };
    if (gone.size) roster = roster.filter((p) => !gone.has(p.id));
    extra.unshift(`WARNING: ${forced.line} Cheapest drop: ${forced.dropped.join(", ") || "none found"}. Every move below is scored on the roster after that drop.`);
  }
  // Issue #222: past the time budget, the optional parts are skipped and listed in `partial`.
  const t0 = performance.now();
  const budget = typeof w.time_budget_ms === "number" && w.time_budget_ms >= 0 ? w.time_budget_ms : undefined;
  const overBudget = () => budget !== undefined && performance.now() - t0 > budget;
  const partial: string[] = [];
  const screen = screens(w) ? { keep: w.screen_to!, weeks: SCREEN_WEEKS } : undefined;
  const { baseline: base, moves, unranked, kept } = rankWaiverMoves(roster, cands, env, { top: w.top ?? 8, ...(screen ? { screen } : {}) });
  const winPct = (x: number) => Math.round(x * 100);
  const puntOf = (after: Score) => (punted && after.puntWeekWin !== undefined && base.puntWeekWin !== undefined
    ? { week_win_pct: winPct(after.puntWeekWin), delta_points: pct1(after.puntWeekWin - base.puntWeekWin) } : undefined);
  const eachPuntOf = (after: Score) => {
    if (!eachPunt || !after.each || !base.each) return undefined;
    const f = eachPuntFit(base, after, eachPunt);
    return { kept: f.kept, expected_categories: f.after_expected_categories, delta_categories: f.delta_categories };
  };
  const w0 = st.env.weeks[0]!;
  const gamesFirst = (e: Entry) => Math.round((w0.gamesOf ? w0.gamesOf(e) : w0.gamesFor(e.team)) * 10) / 10;
  let bestUse: WaiverOutput["best_use_of_adds"];
  if (w.adds_left !== undefined) {
    if (!Number.isInteger(w.adds_left) || w.adds_left < 0) throw new Error("waiver.adds_left must be a whole number of 0 or more");
    if (w.adds_left === 0) bestUse = { adds_left: 0, moves: [], week_win_pct: winPct(base.weekWin), delta_points: 0, ...(base.each ? { expected_categories: r2(base.each.score), delta_categories: 0 } : {}), note: "You have no adds left this week, so no pickup can be made this matchup." };
    else {
      // Greedy, measured: apply the best move, re-rank the rest against the changed roster, repeat. The combined roster is re-simulated at the end.
      // With a screen, the later picks are chosen among the best screened candidates.
      // Issue #222 (group): the first pick is the best of the moves already measured above (no new simulation); each later pick is
      // chosen on a shorter run (GROUP_PICK_WEEKS) and only while the time budget lasts. The combined roster is measured in full.
      let cur = roster, left = (screen ? kept.slice(0, GROUP_FROM) : kept).slice(), spots = plan.openSpots;
      const picked: { add: Entry; drop: Entry | null; cost?: DropCost }[] = [];
      // Issue #105: the streaming plan's season check (#58): a drop whose cost over the rest of the season (after the horizon) is
      // more than the move gains over the horizon is not used; that player is then kept for the rest of the group.
      const end = horizonEnd(st.env);
      let guardMade: DropGuard | undefined, guardTried = false;
      const guard = () => {
        if (!guardTried && rosGuard && end) { guardTried = true; guardMade = rosGuard(end, new Set(roster.map((p) => p.id))); }
        return guardMade;
      };
      const onRoster = new Set(roster.map((p) => p.id));
      const horizonWeeks = st.env.weeks.reduce((n, x) => n + (x.periodWeeks ?? 1), 0);
      const unit = each ? 1 : 100;
      const costOf = (drop: Entry, add: Entry): DropCost | undefined => {
        const g = guard();
        if (!g) return undefined;
        if (onRoster.has(drop.id)) return g.cost(drop.id, add.id);
        // A player added earlier in the group: on the roster with that move's drop replaced by him.
        const earlier = picked.find((p) => p.add.id === drop.id);
        return g.costAfter(drop.id, add.id, earlier?.drop?.id ?? null);
      };
      const blocked = new Map<number, string>();
      const want = Math.min(w.adds_left, 5);
      let reused: (typeof moves)[number] | undefined, cut: string | undefined;
      for (let i = 0; i < want; i++) {
        if (i > 0 && overBudget()) { cut = partialGroup(picked.length, w.adds_left); partial.push(cut); break; }
        let m: (typeof moves)[number] | undefined;
        let cost: DropCost | undefined;
        for (;;) {
          const droppable = cur.filter((p) => !blocked.has(p.id));
          // First pick: the moves measured above, while their drop is not blocked; then a fresh ranking (shorter run after the first pick).
          const first = i === 0 && !blocked.size;
          const short = { simWeeks: Math.min(env.simWeeks, GROUP_PICK_WEEKS), quickWeeks: Math.min(env.quickWeeks ?? env.simWeeks, GROUP_QUICK_WEEKS) };
          const r = first ? { moves } : rankWaiverMoves(cur, left, { ...env, openSpots: spots, ...(i > 0 ? short : {}) }, { top: i > 0 ? GROUP_PICK_TOP : 8, droppable });
          // Pick by the measured change in the weekly win chance (every listed move already raises it).
          m = r.moves.slice().sort((a, b) => b.delta - a.delta)[0];
          cost = m?.drop ? costOf(m.drop, m.add) : undefined;
          if (!m || !m.drop || !costsMoreThanItGains(cost, m.delta * unit * horizonWeeks, guard()?.weeks_left ?? 0)) break;
          blocked.set(m.drop.id, m.drop.name);
          m = undefined;
        }
        if (!m) break;
        if (i === 0) reused = !blocked.size ? m : undefined;
        picked.push({ add: m.add, drop: m.drop, ...(cost ? { cost } : {}) });
        cur = (m.drop ? cur.filter((p) => p.id !== m.drop!.id) : cur).concat(m.add);
        if (!m.drop) spots--;
        left = left.filter((p) => p.id !== m.add.id);
      }
      // One pick taken from the measured moves: its score is already the full measurement of this roster.
      const after = picked.length === 1 && reused ? reused.after : scoreRoster(cur, env);
      const pf = picked.length > 0 ? puntOf(after) : undefined;
      const none = picked.length === 0 ? { note: `No add helps this week: every candidate move lowers or leaves unchanged your ${each ? "expected categories won" : "weekly win chance"}.` } : {};
      bestUse = {
        adds_left: w.adds_left, moves: picked.map((p) => ({ add: p.add.name, drop: p.drop?.name ?? null, add_games: gamesFirst(p.add), ...(p.cost ? { drop_cost: p.cost } : {}) })),
        ...(blocked.size ? { season_cost_blocked: [...blocked.values()] } : {}),
        week_win_pct: winPct(after.weekWin), delta_points: pct1(after.weekWin - base.weekWin),
        ...(after.each && base.each ? { expected_categories: r2(after.each.score), delta_categories: r2(after.each.score - base.each.score), categories_delta: eachCatDelta(after, base, after.each.tieValue) } : {}),
        ...none,
        ...(cut ? { note: cut } : picked.length > 0 && moves.length > w.adds_left ? { note: `You have ${w.adds_left} add(s) left and ${moves.length} ranked moves: this is the best group of moves within your adds, chosen by re-simulating the combined roster.` } : {}),
        ...(pf ? { punt_fit: pf } : {}),
        ...(picked.length > 0 && eachPuntOf(after) ? { each_punt_fit: eachPuntOf(after)! } : {}),
      };
    }
  }
  // Issue #68: this matchup's number for each ranked move, from the live streaming model (never blended with the horizon's).
  // Issue #222: worked out after the group of adds (which needs none of them), moves in rank order; past the budget the rest go
  // without it, so the group of adds always gets the time first.
  const liveScores: (ThisMatchup | ThisMatchupNone)[] = [];
  if (live) {
    for (let i = 0; i < moves.length; i++) {
      if (overBudget()) {
        partial.push(partialMatchup(moves.slice(i).map((m) => m.add.name)));
        for (let j = i; j < moves.length; j++) liveScores.push("time_limit");
        break;
      }
      const e = moves[i]!.add, d = moves[i]!.drop;
      liveScores.push(live.score({ name: e.name, ...(e.positions ? { positions: e.positions } : {}) }, d?.name ?? null, d ? liveDropAlternatives(roster, e, d) : []));
    }
  }
  const out: WaiverOutput = {
    weeks_used: st.weeksUsed, games_source: st.gamesSource, schedule_incomplete: st.scheduleIncomplete,
    baseline_week_win_pct: winPct(base.weekWin),
    ...(base.each ? { baseline_expected_categories: r2(base.each.score) } : {}),
    moves: moves.map((m) => ({
      add: m.add.name, drop: m.drop?.name ?? null, week_win_pct: winPct(m.after.weekWin),
      ...(m.after.each
        ? {
          delta_points: pct1(m.after.weekWin - base.weekWin), drop_only_points: pct1(m.dropOnly.weekWin - base.weekWin), add_effect_points: pct1(m.after.weekWin - m.dropOnly.weekWin),
          expected_categories: r2(m.after.each.score), delta_categories: r2(m.delta), drop_only_categories: r2(m.dropOnlyDelta), add_effect_categories: r2(m.addDelta),
          categories_delta: eachCatDelta(m.after, base, m.after.each.tieValue),
        }
        : { delta_points: pct1(m.delta), drop_only_points: pct1(m.dropOnlyDelta), add_effect_points: pct1(m.addDelta) }),
      add_confidence: m.add.confidence ?? "none", add_games_basis: Math.round(m.add.effectiveGames ?? 0), add_games: gamesFirst(m.add), ...(m.add.basis ? { add_basis: m.add.basis } : {}), ...(m.pointsDelta !== undefined ? { expected_week_points_delta: Math.round(m.pointsDelta * 10) / 10 } : { categories_delta_points: catDelta(m.categoryDelta), ...catPct(base, m.after) }),
      ...(eachPuntOf(m.after) ? { each_punt_fit: eachPuntOf(m.after)! } : {}),
      ...(riskById.has(m.add.id) ? { risk: questionableRisk(m.add.name, riskById.get(m.add.id)!) } : {}),
      ...(punted && puntOf(m.after) ? { punt_fit: { ...puntOf(m.after)!, categories_delta_points: unpunted(catDelta(m.categoryDelta), punted) } } : {}),
    })),
    ...(punted && base.puntWeekWin !== undefined ? { punt_fit: { punted, baseline_week_win_pct: winPct(base.puntWeekWin) } } : {}),
    ...(eachPunt && base.each ? { each_punt_fit: { punted: eachPunt, kept: eachPuntFit(base, base, eachPunt).kept, baseline_expected_categories: r2(keptScore(base, eachPunt)) } } : {}),
    ...(bestUse ? { best_use_of_adds: bestUse } : {}),
    il_moves: plan.moved, open_spots: plan.openSpots, ...(forced ? { forced_drop: forced } : {}), injury_notes: notes,
    not_ranked: unranked.map((u) => explainUnranked(u, roster, st.env.slots, st.env.weeks.some((w) => w.daily))),
    players_basis: playersBasis([input.roster, candList], snapshot, st.estimated),
    ...(poolInfo ? { pool: { ...poolInfo, simulated: cands.length } } : {}),
    ...(doubtfulSkipped.length ? { doubtful_skipped: doubtfulSkipped } : {}),
    names, assumptions: [...(spot ? openSpotWording(st.assumptions) : st.assumptions), ...extra, ...(doubtfulSkipped.length ? [doubtfulSkipNote(doubtfulSkipped)] : []), ...(poolInfo?.ranked_by === "blended_value" ? [blendPoolNote(poolInfo.windows ?? [], poolInfo.rank_only_windows ?? [])] : []), ...avail.notes, "Moves are ranked by the total change in your weekly win chance, so an add into an open spot can rank above a swap. A player who would not enter your lineup, or who adds nothing beyond removing the drop, is listed as not ranked.", ...(punted ? [puntNote(punted)] : []), ...(each && w.punt?.length ? [EACH_PUNT_NOTE] : [])],
  };
  if (live) {
    // Issue #68: this matchup's number for each listed move, from the live streaming model; never blended with the horizon's.
    out.this_matchup_baseline = live.baseline;
    for (let i = 0; i < out.moves.length; i++) {
      const t = liveScores[i];
      if (typeof t === "object") out.moves[i]!.this_matchup = t;
      else if (t) out.moves[i]!.this_matchup_none = t;
    }
    // Issue #216 (Daniel's decision): pickups are judged on this matchup only, so live moves are ranked by it unless the user
    // asked for the weeks after ("horizon"). A move the time budget left without it goes last.
    const byThisMatchup = (w.rank_by ?? "this_matchup") === "this_matchup";
    if (byThisMatchup) {
      const key = (m: WaiverOutput["moves"][number]) => (m.this_matchup ? (m.this_matchup.delta_categories ?? m.this_matchup.expected_points_delta ?? m.this_matchup.delta_points) : -Infinity);
      out.moves.sort((a, b) => key(b) - key(a));
      // ANA-273 (Daniel, Dec 21): the drop is chosen this matchup too, among the horizon's drop and players close to him in value,
      // so a drop with games left this week can give way to one with none. The horizon numbers keep their own drop (`horizon_drop`).
      for (const m of out.moves) {
        const td = m.this_matchup?.drop;
        if (td !== undefined && td !== m.drop) { m.horizon_drop = m.drop; m.drop = td; }
      }
    }
    // ANA-273: the forecast table (category leagues), each move's trade-offs, and the streaming plan over the live moves.
    if (status?.length && !input.league.scoring) {
      const fc = buildForecast(status);
      out.forecast = fc;
      for (const m of out.moves) {
        const t = tradeOffs(m.this_matchup?.categories_pct, fc.targets);
        if (t) m.trade_offs = t;
      }
    }
    if (live.plan) {
      const picks = out.moves.filter((m) => m.this_matchup && (m.this_matchup.delta_categories ?? m.this_matchup.expected_points_delta ?? m.this_matchup.delta_points) > 0).slice(0, PLAN_MOVES);
      if (picks.length && w.adds_left !== 0) {
        if (overBudget()) partial.push(PARTIAL_PLAN);
        else {
          const entry = new Map(cands.map((c) => [c.name, c]));
          const adds = picks.map((m) => { const e = entry.get(m.add); return { name: m.add, ...(e?.positions ? { positions: e.positions } : {}) }; });
          const drops = [...new Set(picks.map((m) => m.drop).filter((x): x is string => x !== null))];
          const sp = waiverPlanOf(live.plan(adds, drops, { ...(w.adds_left !== undefined ? { adds_left: w.adds_left } : {}), open_spot: picks.some((m) => m.drop === null) }), out.forecast);
          if (sp) out.streaming_plan = sp;
        }
      }
    }
    out.assumptions.unshift(liveWaiverNote(st.leaguemates));
  }
  if (partial.length) out.partial = partial;
  if (each) {
    out.assumptions = out.assumptions.map(eachWording);
    for (const n of out.not_ranked) n.explanation = eachWording(n.explanation);
    if (out.best_use_of_adds?.note) out.best_use_of_adds.note = eachWording(out.best_use_of_adds.note);
  }
  out.card = buildWaiverCard(out, {
    categoryOrder: [...(st.env.engine?.codes ?? CATEGORIES)], points: Boolean(input.league.scoring), daily: st.env.weeks.some((w) => w.daily), each: Boolean(each),
    teamName: input.team_name, periodWeeks: st.env.weeks.map((w) => w.periodWeeks ?? 1),
    leftOut: leftOutWarnings([names]).map((x) => x.replace(/^WARNING: /, "")), ...(status ? { status } : {}), ...(live ? { live: true } : input.matchup?.so_far ? { liveScore: true } : {}), ...(eachPunt ? { eachPunt } : {}),
  });
  const streaming_card = buildWaiverStreamingCard(out, { teamName: input.team_name, periodWeeks: st.env.weeks.map((w) => w.periodWeeks ?? 1), each: Boolean(each), ...(eachPunt ? { eachPunt } : {}) });
  if (streaming_card) out.streaming_card = streaming_card;
  return out;
}

/**
 * A trade must move players across: each one given is on your roster, each one acquired is not, and nobody is on both
 * sides (issue #36). Throws a plain message naming the player otherwise.
 */
export function checkTradeSides(give: { id: number; name: string }[], get: { id: number; name: string }[], myIds: Set<number>): void {
  const both = give.filter((p) => get.some((q) => q.id === p.id));
  if (both.length > 0) throw new Error(`${both.map((p) => p.name).join(", ")} ${both.length === 1 ? "is" : "are"} on both sides of the trade: a player cannot be given and acquired in the same trade.`);
  const notMine = give.filter((p) => !myIds.has(p.id));
  if (notMine.length > 0) throw new Error(`${notMine.map((p) => p.name).join(", ")} ${notMine.length === 1 ? "is" : "are"} not on your roster: you do not have ${notMine.length === 1 ? "him" : "them"} to give.`);
  const already = get.filter((p) => myIds.has(p.id));
  if (already.length > 0) throw new Error(`${already.map((p) => p.name).join(", ")} ${already.length === 1 ? "is" : "are"} already on your roster: a trade can only bring in players from another team.`);
}

const withVeto = (v?: VetoNote) => (v ? { veto_note: v } : {});
/** Issue #227: only with Yahoo ownership for every player (otherwise nothing to say about how the owner sees them). */
const withMarket = (m?: Market) => (m?.leans ? { market: m } : {});

/** Issue #52: how far a near-miss may lower the other team's week win chance, in points. */
export const NEAR_MISS_POINTS = 2;
/** The same for each-category leagues (issue #51), in expected categories won a week. */
export const NEAR_MISS_CATEGORIES = 0.05;
/** Issue #106: the least an offer must raise your week win chance, in points; smaller is no real change and is not offered. */
export const MIN_GAIN_POINTS = 1;
/** The same for each-category leagues, in expected categories won a week. */
export const MIN_GAIN_CATEGORIES = 0.02;
/** A player tagged OUT with no return date, assumed back next week by the model. */
const assumedBack = (e: Entry) => Boolean(e.avail?.assumedReturn);
/** The same players with those of `outs` out until `back` instead of next week. */
const outAMonth = (outs: Entry[], back: string) => {
  const ids = new Set(outs.map((p) => p.id));
  return (list: Entry[]): Entry[] => list.map((e) => (ids.has(e.id) && e.avail?.assumedReturn ? { ...e, avail: { ...e.avail, returnDate: back } } : e));
};
const outNote = (names: string[], next: string, month: string, where: string) =>
  `${names.join(", ")} ${names.length === 1 ? "is" : "are"} tagged OUT with no return date. The headline numbers assume ${names.length === 1 ? "him" : "them"} back next week (${next}); ${where} scores the same trade with ${names.length === 1 ? "him" : "them"} out a month (back ${month}). Both are assumptions; a return date in the request replaces them.`;

/** Issue #60: "Name: why" for each low-confidence player in `list`. */
const lowConfidence = (list: Entry[]): string[] => list.flatMap((e) => { const n = lowConfidenceNote(e.basis); return n ? [`${e.name}: ${n}`] : []; });
const isLowConfidence = (e: Entry) => e.basis?.few_games === true;

/**
 * Issue #52: the trade search's count of swaps scored and why the list is as long as it is, in plain words. Issue #106: with
 * `each`, in expected categories won; the swaps that gain too little, and the offers that cost the other team a little.
 */
export function searchExplain(s: SearchStats, listed: number, top: number, each = false, packages = false, size = packages ? 2 : 1): string {
  const one = (k: number) => k === 1;
  const win = each ? "expected categories won" : "week win chance";
  const amount = (pts: number, cats: number) => (each ? `${cats} categories a week` : `${pts} point${pts === 1 ? "" : "s"}`);
  const parts = [`${s.pairs} ${packages ? "" : "one-for-one "}swap${one(s.pairs) ? " was" : "s were"} scored${s.slotBlocked ? ` (${s.slotBlocked} left out because a required lineup slot would be empty)` : ""}.`];
  const small = s.tooSmall ?? 0, cost = s.costThem ?? 0;
  // Issue #245: plain words. "Leaves the other team at least as well off" (it does not lower their number), and the near-fair
  // swaps "cost them a little, less than they gain you"; never "every one lowers the other team's, and 18 lower it by less".
  const asWell = (n: number) => (one(n) ? "leaves the other team at least as well off" : "leave the other team at least as well off");
  const both = `${s.helpBoth < top && s.helpBoth + cost < top ? "only " : ""}${s.helpBoth}`;
  const lower = cost ? `${s.helpBoth === 0 ? ", but" : ", and"} ${cost} ${s.helpBoth === 0 ? "" : "more "}cost${one(cost) ? "s" : ""} them a little, less than ${one(cost) ? "it gains" : "they gain"} you (at most ${amount(NEAR_MISS_POINTS, NEAR_MISS_CATEGORIES)}), so ${one(cost) ? "it is an offer" : "they are offers"} too` : "";
  const noneBoth = (n: number) => (s.helpBoth === 0 ? (cost ? `none ${asWell(1)}` : one(n) ? "it leaves the other team worse off" : "every one leaves the other team worse off") : `${both} ${asWell(s.helpBoth)}`);
  if (s.helpYou === 0) parts.push(`None raises your ${win}.`);
  else if (small) {
    const rest = s.helpYou - small;
    parts.push(`${s.helpYou} ${one(s.helpYou) ? "raises" : "raise"} your ${win}; ${small === s.helpYou ? (one(small) ? "it does" : "all do") : `${small} of ${one(s.helpYou) ? "it" : "those"} do${one(small) ? "es" : ""}`} so by less than ${amount(MIN_GAIN_POINTS, MIN_GAIN_CATEGORIES)}, too little to propose.`);
    if (rest > 0) parts.push(`Of the other ${rest}, ${noneBoth(rest)}${lower}.`);
  } else parts.push(`${s.helpYou} ${one(s.helpYou) ? "raises" : "raise"} your ${win}; ${s.helpBoth === 0 ? noneBoth(s.helpYou) : `${both} of ${one(s.helpYou) ? "it" : "those"} ${asWell(s.helpBoth)}`}${lower}.`);
  if (s.held < s.rescored) parts.push(`A closer check with more simulated weeks keeps ${s.held} of the best ${s.rescored}.`);
  parts.push(listed >= top ? `The best ${top} are listed.` : listed === 0 ? `So no ${size > 1 ? `swap of up to ${size} players a side` : "one-for-one swap"} with this team helps both sides right now.` : `So ${listed} offer${one(listed) ? " is" : "s are"} listed, not the ${top} asked for.`);
  const k = s.nearMisses.length;
  if (k) parts.push(`${k} near-miss${one(k) ? " helps" : "es help"} you but ${one(k) ? "lowers" : "lower"} the other team's ${win} as much or more, by up to ${amount(NEAR_MISS_POINTS, NEAR_MISS_CATEGORIES)}: listed apart in \`near_misses\`, not as offers.`);
  const h = s.heldOut?.length ?? 0;
  if (h) parts.push(`${h} swap${one(h) ? "" : "s"} that help${one(h) ? "s" : ""} both sides would bring you a player with few games this season, valued mostly on last season: listed apart in \`near_misses\`, not as offers.`);
  return parts.join(" ");
}

function runTrade(input: AnalyzeInput, snapshot: Snapshot, reference: string, currentSeason: string, baseline: ReturnType<typeof buildBaseline>): TradeOutput {
  // Issue #225: from the next week on.
  const t = tradeStart(input, snapshot);
  return tradeWith(t.input, t.snapshot, moveSetup(t.input, input.trade!, t.snapshot, reference, currentSeason, baseline, "rest_of_season"));
}

/**
 * Issue #69: each give / get entry with what it leaves out (injury, status, return date, positions, rank, % rostered) taken from
 * the same player's entry on `roster`. What the entry gives itself wins.
 */
export function inheritRefs(list: PlayerRef[], roster: PlayerRef[], snapshot: Snapshot): PlayerRef[] {
  const idOf = (n: string) => { const h = resolvePlayer(n, snapshot.players); return h.status === "matched" ? h.player.id : undefined; };
  const ids = roster.map((r) => idOf(r.name));
  return list.map((r) => {
    const id = idOf(r.name);
    const i = id !== undefined ? ids.indexOf(id) : roster.findIndex((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase());
    const m = i >= 0 ? roster[i]! : undefined;
    if (!m) return r;
    const out: PlayerRef = { ...r };
    for (const k of ["injury", "status", "return_date", "positions", "rank", "pct_rostered"] as const) if (out[k] === undefined && m[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = m[k];
    return out;
  });
}

/** Issue #82: drop candidates listed when the roster is over. */
const FORCED_OPTIONS = 5;
/** Issue #173: simulated weeks per move in the waiver's screening pass (the full quick pass uses up to 3000). */
const SCREEN_WEEKS = 600;
/** Issue #173: with a screen, the group of adds is chosen among the best this many screened candidates (each step re-ranks them). */
const GROUP_FROM = 12;
/** Issue #222 (group): later picks of the group are chosen on this many simulated weeks, among this many re-scored moves (the combined roster is measured in full). */
const GROUP_PICK_WEEKS = 1500;
const GROUP_QUICK_WEEKS = 600;
const GROUP_PICK_TOP = 3;
/** Issue #222: the lines for what the time budget skipped. */
export const PARTIAL_GROUP = "Time limit: the best group of adds within your adds left was not worked out this run; each move below is still measured in full. Ask again for the group.";
/** Issue #222 (group): the budget ran out after `done` of the group's picks; what was picked is measured in full. */
export const partialGroup = (done: number, addsLeft: number) =>
  `Time limit: the group of adds covers ${done} of your ${addsLeft} adds left; the rest was not worked out this run. The group shown is measured in full. Ask again for the rest.`;
export const partialMatchup = (adds: string[]) => `Time limit: this matchup's number was not worked out for ${adds.join(", ")}; their other numbers are measured in full. Ask about one by name for it.`;
/** Issue #72: the warning when `roster_spots` may count the IL slots (it is the non-IL count). */
export const PHANTOM_SPOTS = "WARNING: Roster spots may include IL slots: open spots may be wrong.";
/** Issue #72: the waiver assumptions with a real open spot valued at the top-5 free-agent average. */
export const openSpotWording = (a: string[]): string[] => a.map((x) => x
  .replace("An empty lineup spot is filled by a replacement-level player.", "An open roster spot is valued at the average of the top 5 free agents.")
  .replace("and open roster spots are filled with replacement-level players, as could be added from waivers.", "and an open roster spot is valued at the average of the top 5 free agents."));

/** Issue #72: the move assumptions with an open spot valued as a streaming spot. */
export const streamWording = (a: string[], st?: MoveSetup): string[] => (st && st.openSpot === st.env.replacement ? a : a.map((x) => x
  .replace("An empty lineup spot is filled by a replacement-level player.", "An open roster or lineup spot is valued as a streaming spot: the average of the top 5 free agents, with 1.33 times a held player's games.")
  .replace("and open roster spots are filled with replacement-level players, as could be added from waivers.", "and an open roster spot is valued as a streaming spot (the average of the top 5 free agents, with 1.33 times a held player's games).")));

/** Issue #120: a package's players as one line ("A + B"). */
const nameList = (ps: Entry[]) => ps.map((p) => p.name).join(" + ");

/** The trade evaluation or search for a prepared environment. */
export function tradeWith(input: AnalyzeInput, snapshot: Snapshot, st: MoveSetup): TradeOutput {
  const t0 = input.trade!;
  // Issue #69: a give / get entry takes what it leaves out (injury, status, positions, rank, % rostered) from the roster it is on.
  const t: TradeInput = { ...t0, ...(t0.give ? { give: inheritRefs(t0.give, input.roster, snapshot) } : {}), ...(t0.get && t0.other_roster ? { get: inheritRefs(t0.get, t0.other_roster, snapshot) } : {}) };
  const names: NameResult[] = [];
  const notes: string[] = [];
  const ctx: ResolveCtx = { asOf: asOfOf(input, snapshot), ramp: input.ramp, notes, ilBack: true };
  const mine = resolveList(input.roster, snapshot, st.estimated, names, "", ctx);
  const theirs = t.other_roster ? resolveList(t.other_roster, snapshot, st.estimated, names, " (other team)", ctx) : [];
  if (mine.length === 0) throw new Error("none of the roster players could be matched");
  const slotMode = Boolean(st.env.slotList);
  const noPos = [...mine, ...theirs].filter((p) => !p.positions).map((p) => p.name);
  const checkSlots = slotMode && noPos.length === 0;
  const each = st.env.eachCategory;
  const punted = each ? undefined : parsePunt(t.punt, st.env.engine?.codes ?? CATEGORIES);
  const eachPunt = each ? parsePunt(t.punt, st.env.engine?.codes ?? CATEGORIES) : undefined;
  const extra = { checkSlots, ...(punted ? { punt: punted } : {}) };
  const eachNotes = (o: TradeOutput): TradeOutput => {
    if (!each) return o;
    o.assumptions = o.assumptions.map(eachWording);
    if (t.punt?.length) o.assumptions.push(EACH_PUNT_NOTE);
    return o;
  };
  // The headline: the rest of the season (#39) when there is one, else the next weeks. `nearEnv`: the next weeks.
  // Issue #72: an open roster spot on either side is valued as a streaming spot.
  const nearEnv = { ...st.env, ...extra, replacement: st.openSpot };
  const env = st.season ? { ...st.season.env, ...extra, replacement: st.openSpot } : nearEnv;
  // Issue #226: with the league's real rosters the other team plays the average of the teams other than theirs, and your weeks
  // against the trade partner use their roster after the trade.
  const real = st.real;
  const theirNear = real ? { ...real.partnerEnv, ...extra, replacement: st.openSpot } : nearEnv;
  const theirEnv = real ? (st.season && real.partnerSeason ? { ...real.partnerSeason, ...extra, replacement: st.openSpot } : theirNear) : env;
  const afterOf = (nextTheirs: Entry[], near: boolean): MoveEnv => {
    const a = real?.after?.(nextTheirs);
    if (!a) return near ? nearEnv : env;
    return near || !st.season || !a.season ? { ...a.env, ...extra, replacement: st.openSpot } : { ...a.season, ...extra, replacement: st.openSpot };
  };
  const theirsAfter = (theirRoster: Entry[], gets: Entry[], gives: Entry[]) => { const ids = new Set(gets.map((p) => p.id)); return theirRoster.filter((p) => !ids.has(p.id)).concat(gives); };
  /** Your side of a trade (issue #226: the weeks after it see the partner's new roster). */
  const youSide = (m: Entry[], gives: Entry[], gets: Entry[], th: Entry[], near = false) => evaluateTrade(m, gives, gets, near ? nearEnv : env, afterOf(theirsAfter(th, gets, gives), near));
  /** The other team's side. */
  const themSide = (th: Entry[], gets: Entry[], gives: Entry[], near = false) => evaluateTrade(th, gets, gives, near ? theirNear : theirEnv);
  const slotNote = slotMode ? [checkSlots ? "Trades that would leave a required lineup slot with nobody eligible are not recommended." : `WARNING: no positions were given for ${noPos.slice(0, 6).join(", ")}${noPos.length > 6 ? ", ..." : ""}, so they only fill UTIL and the check for empty required slots is OFF.`] : [];
  const base = {
    horizon: st.season ? "rest_of_season" as const : "next_weeks" as const, ...(st.season ? { horizon_span: st.season.span } : {}), opponents: real ? real.basis : "typical" as const,
    weeks_used: st.season ? st.season.weeksUsed : st.weeksUsed, games_source: st.gamesSource,
    schedule_incomplete: st.season ? st.season.scheduleIncomplete : st.scheduleIncomplete, injury_notes: notes, names,
  };
  const horizonNote = st.season ? [st.season.note] : [...(t.horizon !== "weeks" ? ["The data has no day-by-day schedule to the end of the season, so the trade is scored over the next weeks only."] : [])];
  const daily = env.rosterSpots !== undefined && env.weeks.some((w) => w.daily);
  const monthBack = addDays(ctx.asOf, OUT_A_MONTH_DAYS);
  const cardContext = (extraCtx: Partial<TradeCardContext> = {}): TradeCardContext => ({
    categoryOrder: [...(st.env.engine?.codes ?? CATEGORIES)], points: Boolean(input.league.scoring), daily, nearWeeks: st.weeksUsed.length, each: Boolean(each),
    leftOut: leftOutWarnings([names]).map((w) => w.replace(/^WARNING: /, "")), ...(eachPunt ? { eachPunt } : {}), ...extraCtx,
  });
  if (t.search) {
    if (theirs.length === 0) throw new Error("trade.search needs trade.other_roster");
    // A player listed on both rosters can never be acquired (issue #36): leave him out of the search and say so.
    const myAll = new Set(resolveList(input.roster.map((r) => ({ name: r.name })), snapshot, st.estimated, []).map((p) => p.id));
    const shared = theirs.filter((p) => myAll.has(p.id));
    const top = t.top ?? 5;
    const stats = {} as SearchStats;
    // Issue #120: players asked for on either side, as ids on the rosters (a name not on that roster stops the search with a question).
    const pickIds = (list: PlayerRef[] | undefined, pool: Entry[], sfx: string): number[] | undefined => {
      if (!list?.length) return undefined;
      const got = resolveList(list, snapshot, st.estimated, names, sfx);
      const ids = got.map((p) => p.id).filter((id) => pool.some((q) => q.id === id));
      if (ids.length < list.length) throw new Error(`trade.search: every ${sfx.includes("give") ? "give" : "get"} player must be on ${sfx.includes("give") ? "your roster" : "trade.other_roster"} (${list.map((r) => (typeof r === "string" ? r : r.name)).join(", ")})`);
      return ids;
    };
    const giveIds = pickIds(t.give, mine, " (give)"), getIds = pickIds(t.get, theirs, " (get)");
    let maxPlayers = Math.max(1, Math.min(3, Math.floor(t.max_players ?? 1)));
    // Issue #215: a player the league page lists Doubtful is never suggested (unless the user asked for him by name); a
    // Questionable one only with the risk stated.
    const injuryOf = new Map<number, string>();
    for (const r of t.other_roster ?? []) {
      if (typeof r === "string" || !r.injury) continue;
      const h = resolvePlayer(r.name, snapshot.players);
      if (h.status === "matched") injuryOf.set(h.player.id, r.injury);
    }
    const skipGet = new Set(theirs.filter((p) => taggedDoubtful(injuryOf.get(p.id)) && !getIds?.includes(p.id)).map((p) => p.id));
    const doubtfulNote = skipGet.size ? [doubtfulSkipNote(theirs.filter((p) => skipGet.has(p.id)).map((p) => p.name))] : [];
    const riskOf = (gets: Entry[]) => gets.filter((p) => taggedQuestionable(injuryOf.get(p.id))).map((p) => questionableRisk(p.name, injuryOf.get(p.id)!));
    // Issue #120: a stated punt is the user's own measure, so it chooses and ranks the offers; the overall change stays beside it.
    const puntScore = eachPunt ? (x: Score) => keptScore(x, eachPunt) : punted ? (x: Score) => x.puntWeekWin ?? x.weekWin : undefined;
    const runSearch = (mp: number, into: SearchStats) => searchTrades(mine, theirs.filter((p) => !myAll.has(p.id)), env, {
      ...(puntScore ? { score: puntScore } : {}), ...(giveIds ? { give: giveIds } : {}), ...(getIds ? { get: getIds } : {}), maxPlayers: mp,
      top, stats: into, nearMiss: each ? NEAR_MISS_CATEGORIES : NEAR_MISS_POINTS / 100,
      ...(real ? { theirEnv, afterEnv: (next: Entry[]) => afterOf(next, false) } : {}),
      // Issue #106: an offer gains you a real amount; one that costs them a little, and less than it gains you, is an offer too.
      minGain: each ? MIN_GAIN_CATEGORIES : MIN_GAIN_POINTS / 100, fairCost: each ? NEAR_MISS_CATEGORIES : NEAR_MISS_POINTS / 100,
      ...(skipGet.size ? { skipGet } : {}),
      ...(t.include_low_confidence ? {} : { holdOut: isLowConfidence }) });
    let offers = runSearch(maxPlayers, stats);
    // ANA-245 follow-up: with no size asked for, a partner with no one-for-one offer is searched again with two-player packages,
    // so "no trade helps both sides" is said only when swaps of up to two players a side were tried too.
    let widened = false;
    if (offers.length === 0 && t.max_players === undefined) {
      const wide = {} as SearchStats;
      const more = runSearch(2, wide);
      widened = true; maxPlayers = 2; offers = more;
      Object.assign(stats, wide);
    }
    const look = looker(st.estimated, [input.roster, t.other_roster ?? []], snapshot.players);
    const sharedNote = shared.length > 0 ? [`${shared.map((p) => p.name).join(", ")} ${shared.length === 1 ? "is" : "are"} listed on both your roster and the other team's, so ${shared.length === 1 ? "he was" : "they were"} left out of the search. Check both rosters on your league page.`] : [];
    const searched: TradeOutput = {
      mode: "search", ...base,
      offers: offers.map((o) => {
        const nm = st.season ? youSide(mine, o.gives, o.gets, theirs, true) : undefined, nt = st.season ? themSide(theirs, o.gets, o.gives, true) : undefined;
        return {
          give: nameList(o.gives), get: nameList(o.gets),
          you: sideOf(o.mine, punted ?? eachPunt),
          other_team: sideOf(o.theirs),
          ...(nm && nt ? { next_weeks: { you: sideOf(nm, punted ?? eachPunt), other_team: sideOf(nt) } } : {}),
          ...withVeto(vetoNote(o.gives.map(look), o.gets.map(look), input.league.trade_review)),
          ...withMarket(tradeMarket(o.gives.map(look), o.gets.map(look))),
          ...(() => {
            const outs = [...o.gives, ...o.gets].filter(assumedBack);
            if (!outs.length) return {};
            const L = outAMonth(outs, monthBack);
            return { if_out_a_month: { players: outs.map((p) => p.name), you: sideOf(youSide(L(mine), L(o.gives), L(o.gets), L(theirs)), punted ?? eachPunt), other_team: sideOf(themSide(L(theirs), L(o.gets), L(o.gives))) } };
          })(),
          ...(lowConfidence(o.gets).length ? { low_confidence: lowConfidence(o.gets) } : {}),
          ...(riskOf(o.gets).length ? { risk: riskOf(o.gets) } : {}),
        };
      }),
      explain: `${widened ? "No one-for-one swap helps both sides, so swaps of up to 2 players a side were tried too. " : ""}${searchExplain(stats, offers.length, top, Boolean(each), maxPlayers > 1, maxPlayers)}`,
      assumptions: [...streamWording(st.assumptions, st), ...horizonNote, ...slotNote, ...sharedNote, ...doubtfulNote, each
        ? `Offers are ${maxPlayers > 1 ? `swaps of up to ${maxPlayers} players a side` : "one-for-one swaps"} that raise your expected categories won by at least ${MIN_GAIN_CATEGORIES} a week, and either do not lower the other team's or lower it by less than they raise yours (at most ${NEAR_MISS_CATEGORIES} a week; each offer's \`other_team\` says how much). They model the two rosters only: what the other owner actually values, and positions, are not modelled.`
        : `Offers are ${maxPlayers > 1 ? `swaps of up to ${maxPlayers} players a side` : "one-for-one swaps"} that raise your weekly win chance by at least ${MIN_GAIN_POINTS} point, and either do not lower the other team's or lower it by less than they raise yours (at most ${NEAR_MISS_POINTS} points; each offer's \`other_team\` says how much). They model the two rosters only: what the other owner actually values, and positions, are not modelled.`, ...(punted ? [puntNote(punted)] : []),
        ...(puntScore ? [`Issue #120: with your stated punt (${(eachPunt ?? punted)!.join(", ")}), offers are chosen and ranked by ${eachPunt ? "expected categories won over your kept categories" : "your week win chance with the punted categories counted as lost"} (\`${eachPunt ? "each_punt_fit" : "punt_fit"}\`); the overall change (every category) stays beside it.`] : []),
        ...(giveIds || getIds ? [`Every offer ${[giveIds ? `gives at least one of ${t.give!.map((r) => (typeof r === "string" ? r : r.name)).join(", ")}` : "", getIds ? `gets at least one of ${t.get!.map((r) => (typeof r === "string" ? r : r.name)).join(", ")}` : ""].filter(Boolean).join(" and ")}.`] : []),
        ...(maxPlayers > 1 ? [`Packages (up to ${maxPlayers} players a side) are built from the best few players of each side in the one-for-one pass${giveIds || getIds ? " and every player asked for" : ""}, so not every package is tried. When you get more players than you give, you will need to drop someone: that drop is not chosen or counted here.`] : [])],
    };
    const listApart = (o: (typeof stats.nearMisses)[number]) => {
      const nm = st.season ? youSide(mine, o.gives, o.gets, theirs, true) : undefined, nt = st.season ? themSide(theirs, o.gets, o.gives, true) : undefined;
      return { give: nameList(o.gives), get: nameList(o.gets), you: sideOf(o.mine, punted ?? eachPunt), other_team: sideOf(o.theirs), ...(nm && nt ? { next_weeks: { you: sideOf(nm, punted ?? eachPunt), other_team: sideOf(nt) } } : {}) };
    };
    if (stats.heldOut?.length) {
      // Issue #60: listed first, since they help both sides; the reason says why they are not offers.
      searched.near_misses = stats.heldOut.map((o) => ({ ...listApart(o), reason: "low_confidence" as const, low_confidence: lowConfidence(o.gets) }));
      searched.assumptions.push("Swaps that would bring you a player with few games this season (fewer than 5; his value rests mostly on last season) are not offers: they are listed apart in `near_misses` with `reason` \"low_confidence\". Set `include_low_confidence` to list them as offers.");
    }
    if (stats.nearMisses.length) {
      searched.near_misses = [...(searched.near_misses ?? []), ...stats.nearMisses.map(listApart)];
      searched.assumptions.push(each
        ? `Near-misses (\`near_misses\`) help you but lower the other team's expected categories won as much or more, by up to ${NEAR_MISS_CATEGORIES} categories a week, so they are not offers; they are listed apart and the offers' order is unchanged.`
        : `Near-misses (\`near_misses\`) help you but lower the other team's week win chance as much or more, by up to ${NEAR_MISS_POINTS} points, so they are not offers; they are listed apart and the offers' order is unchanged.`);
    }
    const outsListed = [...new Set((searched.offers ?? []).flatMap((x) => x.if_out_a_month?.players ?? []))];
    if (outsListed.length) {
      searched.out_no_date = { players: outsListed, back_next_week: nextMonday(ctx.asOf), out_a_month: monthBack };
      searched.assumptions.push(outNote(outsListed, nextMonday(ctx.asOf), monthBack, "each offer's `if_out_a_month`"));
    }
    searched.players_basis = playersBasis([input.roster, t.other_roster], snapshot, st.estimated);
    eachNotes(searched);
    searched.card = buildTradeCard(searched, cardContext({ top }));
    return searched;
  }
  if (!t.give?.length || !t.get?.length) throw new Error("trade needs give and get (or search with other_roster)");
  // Issue #113: a name that matches no single player stops the trade before any number is computed.
  const unresolved = unresolvedTradeNames(t, snapshot.players);
  if (unresolved.length) {
    for (const [list, sfx] of [[t.give, " (give)"], [t.get, " (get)"]] as const) resolveList(list, snapshot, st.estimated, names, sfx);
    const out: TradeOutput = { mode: "evaluate", ...base, unresolved, assumptions: [] };
    out.card = buildTradeCard(out, cardContext());
    return out;
  }
  // A player you give keeps the injury window read from your roster (issue #52): the other team gets him as he is.
  const given = resolveList(t.give, snapshot, st.estimated, names, " (give)", { ...ctx, notes: [...notes] }).map((g) => { const m = mine.find((x) => x.id === g.id); return m?.avail ? { ...g, avail: m.avail } : g; });
  const got = resolveList(t.get, snapshot, st.estimated, names, " (get)", ctx);
  // Issue #69: a player received OUT or IL goes to the receiving side's injured list when it has room; when it is full he takes
  // an active roster spot (a daily-lock league then leaves off its lowest-valued player) and the output says so.
  const ilFull: { you: string[]; other_team: string[] } = { you: [], other_team: [] };
  const refOf = (refs: PlayerRef[]) => {
    const by = new Map<number, PlayerRef>();
    for (const r of refs) { const h = resolvePlayer(r.name, snapshot.players); if (h.status === "matched") by.set(h.player.id, r); }
    return by;
  };
  const giveRef = refOf(t.give), getRef = refOf(t.get);
  const receive = (list: Entry[], refs: Map<number, PlayerRef>, ownRoster: PlayerRef[], sent: Entry[], who: "you" | "other_team"): Entry[] => {
    const p = placeReceived(list.map((e) => ({ name: e.name, out: Boolean(e.avail), ...(refs.get(e.id) ? { ref: refs.get(e.id)! } : {}) })), ownRoster, sent.filter((e) => e.il).length, input.league);
    ilFull[who].push(...p.full);
    return list.map((e, i) => ({ ...e, il: p.il[i]! }));
  };
  const get = receive(got, getRef, input.roster, given, "you");
  const giveToThem = receive(given, giveRef, t.other_roster ?? [], got, "other_team");
  const give = given;
  // An IL player is not in `mine` (he counts for nothing), but he can still be given away.
  const myIds = new Set(resolveList(input.roster.map((r) => ({ name: r.name })), snapshot, st.estimated, []).map((p) => p.id));
  checkTradeSides(give, get, myIds);
  const look = looker(st.estimated, [t.give, t.get, input.roster, t.other_roster ?? []], snapshot.players);
  const veto = vetoNote(give.map(look), get.map(look), input.league.trade_review);
  const you = youSide(mine, give, get, theirs.length ? theirs : [], false);
  const out: TradeOutput = { mode: "evaluate", ...base, you: sideOf(you, punted ?? eachPunt), assumptions: [...streamWording(st.assumptions, st), ...horizonNote, ...slotNote, ...(punted ? [puntNote(punted)] : [])] };
  if (theirs.length > 0) {
    const them = themSide(theirs, get, giveToThem);
    out.other_team = sideOf(them);
  }
  if (st.season) {
    const ny = youSide(mine, give, get, theirs, true);
    out.next_weeks = { weeks_used: st.weeksUsed, you: sideOf(ny, punted ?? eachPunt) };
    if (theirs.length > 0) { const nt = themSide(theirs, get, giveToThem, true); out.next_weeks.other_team = sideOf(nt); }
  }
  const outs = [...give, ...get].filter(assumedBack);
  if (outs.length) {
    // Issue #52: OUT with no return date. The headline assumes back next week; the same trade with them out a month, beside it.
    const L = outAMonth(outs, monthBack);
    const alt: NonNullable<NonNullable<TradeOutput["out_no_date"]>["if_out_a_month"]> = { you: sideOf(youSide(L(mine), L(give), L(get), L(theirs)), punted ?? eachPunt) };
    if (theirs.length > 0) alt.other_team = sideOf(themSide(L(theirs), L(get), L(giveToThem)));
    if (st.season) {
      alt.next_weeks = { you: sideOf(youSide(L(mine), L(give), L(get), L(theirs), true), punted ?? eachPunt) };
      if (theirs.length > 0) alt.next_weeks.other_team = sideOf(themSide(L(theirs), L(get), L(giveToThem), true));
    }
    const outNames = outs.map((p) => p.name);
    out.out_no_date = { players: outNames, back_next_week: outs[0]!.avail!.returnDate!, out_a_month: monthBack, if_out_a_month: alt };
    out.assumptions.push(outNote(outNames, outs[0]!.avail!.returnDate!, monthBack, "`out_no_date.if_out_a_month`"));
  }
  if (ilFull.you.length || ilFull.other_team.length) {
    out.il_full = { ...(ilFull.you.length ? { you: ilFull.you } : {}), ...(ilFull.other_team.length ? { other_team: ilFull.other_team } : {}) };
    if (ilFull.you.length) out.assumptions.unshift(`${ilFullNote(ilFull.you)} Your injured-list slots are all taken, so ${ilFull.you.length === 1 ? "he is" : "they are"} counted in an active roster spot${daily ? " and your lowest-valued player is left off (see `you.roster_rule`)" : ""}.`);
    if (ilFull.other_team.length) out.assumptions.unshift(`IL full for the other team: they'd need to free a spot for ${ilFull.other_team.join(", ")}, so ${ilFull.other_team.length === 1 ? "he is" : "they are"} counted in an active roster spot${daily ? " and their lowest-valued player is left off (see `other_team.roster_rule`)" : ""}.`);
  }
  if (veto) out.veto_note = veto;
  Object.assign(out, withMarket(tradeMarket(give.map(look), get.map(look))));
  if (lowConfidence(get).length) out.low_confidence = lowConfidence(get);
  out.players_basis = playersBasis([t.give, t.get], snapshot, st.estimated);
  eachNotes(out);
  out.card = buildTradeCard(out, cardContext({ give: give.map((p) => p.name), get: get.map((p) => p.name) }));
  return out;
}
