# ADR 0006: Fantasy Value and Fantasy Ranking

Status: accepted (issue #127, ANA-127; pipeline half DATA-77). Decided with Daniel 2026-12-11/12. Formulas: [scoring-formulas.md](../scoring-formulas.md), the single source of truth.

## Context

The project had several player numbers: a "headline" Fantasy Value (turnovers at 0.2), an equal-weight sum the engine ordered players by, a Python port for the nightly rankings and frozen-constant per-game z-scores. They disagreed, and a ranking list blended last season into "this season".

## Decision

- **Fantasy Value (FV)** = the nine category z-scores x one fixed weights table (PTS/REB/AST 1.0, 3PM/BLK 0.9, STL/FG%/FT%/TO 0.7; FG%/FT% as attempts-weighted impact). It powers every analysis and the per-game `z_score`. It is never used to rank players.
- **Fantasy Ranking (FR)** = FV minus the worst weighted category ("Minus 1"). Games inside the window only, no blend. Average and total lists for 1D/7D/14D/30D/Season; 5-game floor for Season, 1 game for the others. Yardstick: every player at the floor.
- Draft help uses both: FV for your picks, FR for simulated leaguemates.
- Social 爆氣榜 and cold 爆胎榜 scores stay separate and unchanged.
- All else is removed. The weights started from measured skill-vs-luck weights, rounded to one decimal, with STL and TO set to 0.7 by Daniel.

## Consequences

- One implementation (`engine/src/scoring.ts`, `rank.ts`); nba_api runs the vendored engine bundle instead of a port.
- Revisited 2026-12-16 (issue #129, ANA-129, Daniel): the weights table, Minus 1 (worst weighted category, turnovers included) and the FV/FR split stay as decided. FR as a draft list scored 7.5 points of H2H matchup win rate below FV in 3 of 3 seasons, so decisions use FV and FR is for ranking lists only. Nothing from DURANT or DURANT H2H is adopted: FV ties both (-0.6 and +0.5 points). Results: [scoring-formulas.md](../scoring-formulas.md) back-test section. Open, on issue #11: whether draft help's simulated leaguemates draft by FR or FV.
- Amended 2026-12-17 (issue #189, Daniel): Fantasy Ranking squashes each category z above 1 to 1 + ln z before the weights and Minus 1. Fantasy Value (and so every analysis and the per-game `z_score`) stays on the raw z. Draft help's simulated leaguemates use the squashed FR. Reason: block- and rebound-heavy bigs with bad free throws ranked 17 to 20 against 43 to 74 in DURANT; the squash is the simplest method that closes most of that gap (comparison in scoring-formulas.md).
