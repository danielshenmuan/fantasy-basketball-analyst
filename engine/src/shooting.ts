import type { SeasonAverages } from "./types";

/**
 * A player's FG% / FT% as leagues score it: made / attempted (issue #59). Data files up to 2026-12-04 wrote `fg_pct` /
 * `ft_pct` as the mean of each game's percentage, with games without attempts counted as 0, so a player who rarely
 * shoots free throws looked like a poor free-throw shooter. Made and attempted shots are in every current file; the
 * written percentage is only the fallback for an older file or hand-made averages without them.
 *
 * Null when there is no attempt (and no usable fallback): the percentage does not exist, and every use weights it by
 * attempts anyway.
 */
export function shootingPct(a: SeasonAverages, kind: "fg" | "ft"): number | null {
  const made = kind === "fg" ? a.fgm : a.ftm;
  const att = kind === "fg" ? a.fga : a.fta;
  if (typeof made === "number" && Number.isFinite(made) && Number.isFinite(att)) return att > 0 ? made / att : null;
  const pct = kind === "fg" ? a.fg_pct : a.ft_pct;
  return typeof pct === "number" && Number.isFinite(pct) && Number.isFinite(att) && att > 0 ? pct : null;
}

/** `a` with fg_pct / ft_pct set to made / attempted where it has both (0 with no attempt, as the files used to say). */
export function withShootingPct(a: SeasonAverages): SeasonAverages {
  return { ...a, fg_pct: shootingPct(a, "fg") ?? 0, ft_pct: shootingPct(a, "ft") ?? 0 };
}
