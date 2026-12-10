import { CATEGORIES, type Category, type LeagueBaselines, type SeasonAverages } from "./types";
import { leagueBaseline } from "./baseline";
import { categoryZ } from "./fantasyValue";
import { rankingValue, SCORING_METHOD, weightsOf } from "./scoring";
import { ENGINE_VERSION } from "./fantasyValue";
import type { Snapshot } from "./snapshot";

/**
 * The nightly player rankings and per-game fantasy scores for the nba_api pipeline (issue #127). The pipeline runs this
 * code (a bundle built from this file) instead of porting it, so the rankings table, the nightly fantasy score and the
 * plugin's ranking value cannot drift apart.
 *
 * Default league: 12 teams x 13 roster spots. ONE baseline (leagueBaseline) and ONE set of weights (measuredWeights)
 * for every window, so values compare across windows. A window values each player on his per-game averages in it only.
 * Ranked when he has at least half the games of the busiest player in the window (rounded up); everyone else is
 * listed with rank null.
 */
export const RANK_TEAMS = 12, RANK_ROSTER_SPOTS = 13;
export const RANK_WINDOWS = ["season", "last7", "last14", "last30"] as const;
export type RankWindow = (typeof RANK_WINDOWS)[number];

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
  /** last7 / last14 / last30: player id -> that window's line. The season window comes from the snapshot. */
  windows?: Partial<Record<Exclude<RankWindow, "season">, Record<string, WindowLine>>>;
  /** Games to give a fantasy score (usually the season in progress). */
  games?: GameLine[];
}
export interface RankRow {
  player_id: number; name: string; team: string | null; gp: number; mpg: number; value: number;
  z: Record<Category, number>; rank: number | null;
}
export interface RankOutput {
  season: string; reference_season: string; method: string; engine_version: string;
  league: { teams: number; roster_spots: number }; blend_weight_current: number;
  baseline: LeagueBaselines; weights: Record<Category, number>;
  windows: Record<RankWindow, { min_games: number; players: RankRow[] }>;
  game_scores: { player_id: number; game_date: string; score: number }[];
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4 + 0;
const r3 = (x: number) => Math.round(x * 1e3) / 1e3 + 0;

export function minGames(lines: { gp: number }[]): number {
  return Math.max(1, Math.ceil(lines.reduce((m, l) => Math.max(m, l.gp), 0) / 2));
}

/** A game line as per-game "averages" of one game: made / attempted shooting, so its score averages exactly to a window value. */
export function gameAverages(g: GameLine): SeasonAverages {
  return {
    pts: g.pts, reb: g.reb, ast: g.ast, stl: g.stl, blk: g.blk, fg3m: g.fg3m, turnovers: g.turnovers,
    fgm: g.fgm, fga: g.fga, ftm: g.ftm, fta: g.fta,
    fg_pct: g.fga > 0 ? g.fgm / g.fga : 0, ft_pct: g.fta > 0 ? g.ftm / g.fta : 0,
  };
}

/** The per-game fantasy score: the ranking value of one game's line, same baseline and weights. */
export function gameScore(g: GameLine, b: LeagueBaselines, weights: Record<Category, number> = weightsOf(b)): number {
  return rankingValue(categoryZ(gameAverages(g), b), weights);
}

export function rankPlayers(snapshot: Snapshot, input: RankInput = {}): RankOutput {
  const lb = leagueBaseline(snapshot, RANK_TEAMS * RANK_ROSTER_SPOTS, input.reference ?? snapshot.reference_season);
  const { baseline, currentSeason: season } = lb;
  const weights = weightsOf(baseline);
  const windows = {} as RankOutput["windows"];
  for (const key of RANK_WINDOWS) {
    const entries: { p: Snapshot["players"][number]; l: WindowLine }[] = [];
    for (const p of snapshot.players) {
      const l = key === "season" ? p.seasons.find((s) => s.season === season) : input.windows?.[key]?.[String(p.id)];
      if (l && l.gp > 0) entries.push({ p, l });
    }
    const need = minGames(entries.map((e) => e.l));
    const rows = entries.map(({ p, l }) => {
      const z = categoryZ(l.averages, baseline);
      return {
        player_id: p.id, name: p.name, team: p.team ?? null, gp: Math.trunc(l.gp), mpg: Math.round(l.mpg * 100) / 100,
        value: r4(rankingValue(z, weights)), z: Object.fromEntries(CATEGORIES.map((c) => [c, r4(z[c])])) as Record<Category, number>,
        ranked: l.gp >= need,
      };
    });
    rows.sort((a, b) => Number(!a.ranked) - Number(!b.ranked) || b.value - a.value || a.player_id - b.player_id);
    let n = 0;
    windows[key] = { min_games: need, players: rows.map(({ ranked, ...r }) => ({ ...r, rank: ranked ? ++n : null })) };
  }
  return {
    season, reference_season: lb.reference, method: SCORING_METHOD, engine_version: ENGINE_VERSION,
    league: { teams: RANK_TEAMS, roster_spots: RANK_ROSTER_SPOTS }, blend_weight_current: r4(lb.weightCurrent),
    baseline, weights,
    windows,
    game_scores: (input.games ?? []).map((g) => ({ player_id: g.player_id, game_date: g.game_date, score: r3(gameScore(g, baseline, weights)) })),
  };
}
