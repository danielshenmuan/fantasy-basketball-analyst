# ADR 0006: One scoring formula for ranking value and fantasy score

Status: accepted (issue #127, ANA-127; pipeline half DATA-77). Daniel chose the weights on 2026-12-10. Plan: https://claude.ai/artifact/Rv5YWXjeaTkbTV1GHuZ2pn. Formulas: [docs/scoring-formulas.md](../scoring-formulas.md).

## Context

The project had five versions of "how good is this player": the engine's ranking value (equal weights, TO 1), the unused headline `fantasyValue()` (TO 0.2), a Python port of the ranking value in nba_api's nightly rankings, the per-game `z_score` (fixed 2021-era constants, TO 0.2, FGA/20), and the API's season z-total (all-player baseline). Daniel decided they should be one. A back-test then showed that weighting categories by measured skill versus luck drafts better head-to-head teams than any equal-weight variant (+13 points of matchup win rate, 3 of 3 seasons), and that "Minus 1" on top of it costs about 9 points.

## Decision

- **Formula:** value = sum over the nine categories of measured weight x category z. The z is `categoryZ` against `leagueBaseline` (top teams x spots by minutes, last season blended with this one at w = g/(g+40)). The weights are draft help's `measuredWeights` (one implementation, now in `scoring.ts`) on the same pool(s), blended with the same w, and travel on the baseline (`baseline.weights`).
- **No Minus 1, all nine categories** (TO comes out about 0.8).
- **Per-game fantasy score** = the same function on one game's line (`gameScore`). It averages exactly to the ranking value.
- **Single source of truth:** the engine. nba_api runs a bundle of `engine/src/rank-cli.ts` instead of porting the math.
- Social score and cold score stay separate, hand-tuned, unchanged.
- Leagues with other category lists keep equal weights in their ranking value (`anycat.ts`) for now; draft help already weights them. Points leagues use the league's scoring.

## Consequences

- Plugin orderings move: waiver candidate lists, team check values, the simulated typical opponents. Matchup and trade simulations are per category and do not change.
- `fantasyValue()` with no options is the ranking value; `DEFAULT_TO_WEIGHT` is removed.
- nba_api's rankings, `z_score` and API totals change scale when DATA-77 ships. That needs a redeploy from Daniel's Mac.
- ADR 0005's note that `rankings.json` stays plain value is superseded: the nightly table uses measured weights. Draft help's simulated leaguemates still draft by plain value (a stand-in for public equal-weight rankings).
