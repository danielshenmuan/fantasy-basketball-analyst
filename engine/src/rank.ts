import { CATEGORIES, type Category, type LeagueBaselines, type SeasonAverages } from "./types";
import { buildBaseline, leagueBaseline } from "./baseline";
import { categoryZ, ENGINE_VERSION } from "./fantasyValue";
import { fantasyRankingOf, fantasyValueOf, FR_METHOD, FV_METHOD, FV_WEIGHTS } from "./scoring";
import type { Snapshot } from "./snapshot";

/**
 * Fantasy Ranking lists and per-game fantasy scores for the nba_api nightly job (issue #127, ADR 0006). The job runs this
 * code (a bundle of rank-cli.ts), so nothing is ported.
 *
 * FANTASY RANKING: backward-looking, the games inside each window only (no last-season blend, no projection).
 *  - Windows: last1 (the last day), last7, last14, last30, season (season to date).
 *  - Two lists per window: `average` (per-game averages in the window) and `total` (sums over the window).
 *  - Each list has its own yardstick: EVERY player who meets that window's game minimum (no top-156 cut), rebuilt per
 *    window and list (if fewer than 2 qualify, all players with a game). Score = Fantasy Value minus the worst weighted
 *    category (scoring.ts).
 *  - Season list: ranked with at least MIN_GAMES (5) games; the day and 7/14/30-day lists: 1 game. Players under it are
 *    listed with rank null; players with no game are not listed.
 *
 * PER-GAME FANTASY SCORE: Fantasy Value of one game's line on the analyses' yardstick (leagueBaseline, default 12 x 13).
 * The same yardstick and weights go to nba_data.fantasy_baseline, which v_player_daily_game_stats scores z_score with.
 */
export const RANK_TEAMS = 12, RANK_ROSTER_SPOTS = 13;
export const RANK_WINDOWS = ["last1", "last7", "last14", "last30", "season"] as const;
export type RankWindow = (typeof RANK_WINDOWS)[number];
export const RANK_LISTS = ["average", "total"] as const;
export type RankList = (typeof RANK_LISTS)[number];
export const MIN_GAMES = 5;
/** The game floor: MIN_GAMES (5) for the season list only; 1 for the day and the 7/14/30-day lists (Daniel, 2026-12-12). */
export const minGamesFor = (w: RankWindow): number => (w === "season" ? MIN_GAMES : 1);

export interface WindowLine { gp: number; mpg: number; averages: SeasonAverages }
/** One player's box score line for one game (made and attempted shots, not percentages). */
export interface GameLine {
  player_id: number; game_date: string;
  pts: number; reb: number; ast: number; stl: number; blk: number; fg3m: number; turnovers: number;
  fgm: number; fga: number; ftm: number; fta: number;
}
export interface RankInput {
  /** Defaults to the snapshot's reference_season; the season ranked is the one after it. */
  reference?: string;
  /** last1 / last7 / last14 / last30: player id -> that window's per-game line. The season window comes from the snapshot. */
  windows?: Partial<Record<Exclude<RankWindow, "season">, Record<string, WindowLine>>>;
  /** Games to give a fantasy score. */
  games?: GameLine[];
  /** Overrides the game minimum per window (defaults: minGamesFor). The value used is echoed in windows.<key>.min_games. */
  min_games?: Partial<Record<RankWindow, number>>;
}
export interface RankRow {
  player_id: number; name: string; team: string | null; gp: number; mpg: number;
  /** Fantasy Ranking score (what the list is sorted by), Fantasy Value, and the category Minus 1 dropped. */
  fantasy_ranking: number; fantasy_value: number; dropped: Category;
  z: Record<Category, number>; rank: number | null;
}
export interface RankOutput {
  season: string; reference_season: string; fv_method: string; fr_method: string; engine_version: string;
  league: { teams: number; roster_spots: number };
  weights: Record<Category, number>;
  /** The analyses' yardstick (blended), used for the per-game fantasy score. */
  baseline: LeagueBaselines; blend_weight_current: number;
  windows: Record<RankWindow, { min_games: number; average: RankRow[]; total: RankRow[] }>;
  game_scores: { player_id: number; game_date: string; score: number }[];
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4 + 0;
const r3 = (x: number) => Math.round(x * 1e3) / 1e3 + 0;

/** A window's sums from its per-game line: every stat x games (percentages unchanged; made / attempted stay exact). */
export function totalsOf(l: WindowLine): SeasonAverages {
  const a = l.averages, g = l.gp, out = { ...a } as SeasonAverages & Record<string, number | undefined>;
  for (const [k, v] of Object.entries(a)) if (typeof v === "number" && !k.endsWith("_pct") && !k.endsWith("_rate") && k !== "min") out[k] = v * g;
  return out;
}

/** A game line as per-game "averages" of one game: made / attempted shooting, so scores average exactly to a window's FV. */
export function gameAverages(g: GameLine): SeasonAverages {
  return {
    pts: g.pts, reb: g.reb, ast: g.ast, stl: g.stl, blk: g.blk, fg3m: g.fg3m, turnovers: g.turnovers,
    fgm: g.fgm, fga: g.fga, ftm: g.ftm, fta: g.fta,
    fg_pct: g.fga > 0 ? g.fgm / g.fga : 0, ft_pct: g.fta > 0 ? g.ftm / g.fta : 0,
  };
}

/** The per-game fantasy score: Fantasy Value of one game's line. */
export function gameScore(g: GameLine, b: LeagueBaselines): number {
  return fantasyValueOf(categoryZ(gameAverages(g), b));
}

type Entry = { p: Snapshot["players"][number]; l: WindowLine };

function rankList(entries: Entry[], list: RankList, need: number): RankRow[] {
  if (entries.length === 0) return [];
  const lines = entries.map((e) => ({ ...e, stats: list === "total" ? totalsOf(e.l) : e.l.averages }));
  const all = lines.map((x) => ({ player_id: x.p.id, name: x.p.name, gp: x.l.gp, mpg: x.l.mpg, averages: x.stats }));
  const qualified = all.filter((x) => x.gp >= need);
  const pool = qualified.length >= 2 ? qualified : all;
  const b = buildBaseline(pool, pool.length);
  const rows = lines.map(({ p, l, stats }) => {
    const z = categoryZ(stats, b);
    const fr = fantasyRankingOf(z);
    return {
      player_id: p.id, name: p.name, team: p.team ?? null, gp: Math.trunc(l.gp), mpg: Math.round(l.mpg * 100) / 100,
      fantasy_ranking: r4(fr.score), fantasy_value: r4(fantasyValueOf(z)), dropped: fr.dropped,
      z: Object.fromEntries(CATEGORIES.map((c) => [c, r4(z[c])])) as Record<Category, number>, ranked: l.gp >= need,
    };
  });
  rows.sort((a, b) => Number(!a.ranked) - Number(!b.ranked) || b.fantasy_ranking - a.fantasy_ranking || a.player_id - b.player_id);
  let n = 0;
  return rows.map(({ ranked, ...r }) => ({ ...r, rank: ranked ? ++n : null }));
}

export function rankPlayers(snapshot: Snapshot, input: RankInput = {}): RankOutput {
  const lb = leagueBaseline(snapshot, RANK_TEAMS * RANK_ROSTER_SPOTS, input.reference ?? snapshot.reference_season);
  const season = lb.currentSeason;
  const windows = {} as RankOutput["windows"];
  for (const key of RANK_WINDOWS) {
    const entries: Entry[] = [];
    for (const p of snapshot.players) {
      const l = key === "season" ? p.seasons.find((s) => s.season === season) : input.windows?.[key]?.[String(p.id)];
      if (l && l.gp > 0) entries.push({ p, l });
    }
    const over = input.min_games?.[key];
    const need = typeof over === "number" && Number.isFinite(over) && over >= 1 ? Math.trunc(over) : minGamesFor(key);
    windows[key] = { min_games: need, average: rankList(entries, "average", need), total: rankList(entries, "total", need) };
  }
  return {
    season, reference_season: lb.reference, fv_method: FV_METHOD, fr_method: FR_METHOD, engine_version: ENGINE_VERSION,
    league: { teams: RANK_TEAMS, roster_spots: RANK_ROSTER_SPOTS }, weights: { ...FV_WEIGHTS },
    baseline: lb.baseline, blend_weight_current: r4(lb.weightCurrent), windows,
    game_scores: (input.games ?? []).map((g) => ({ player_id: g.player_id, game_date: g.game_date, score: r3(gameScore(g, lb.baseline)) })),
  };
}
