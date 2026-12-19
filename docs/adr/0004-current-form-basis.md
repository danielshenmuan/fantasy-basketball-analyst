# ADR 0004: Players are valued on current form, with one basis per horizon

Status: superseded by [ADR 0008](0008-weighted-per-game-value.md) for how a player is valued (ANA-223, ANA-224). The table of which tools ask for which horizon still holds; both horizons now get the same estimate. Old weights and back-test: [docs/recent-form.md](../recent-form.md).

## Context

Every tool valued players from their last three completed seasons (`estimateAverages`), so a veteran whose role shrank stayed overrated and a player whose role grew stayed underrated. The snapshot now carries last-7, last-15 and last-30-day splits. The tools answer two kinds of question: what happens **next week** (this matchup, waiver and streaming adds, daily lineups) and what happens **over the rest of the season** (trades, the team check, the playoff outlook, roto).

## Decision

Two bases, both in `engine/src/recent.ts`, both fitted on 2025-26:

| Basis | Fitted against | Used by |
|---|---|---|
| `pickup` | per-game production in the next week | matchup (both rosters, the daily lineup and streaming plan), waiver (candidates and your roster) |
| `rest_of_season` | per-game production over the rest of the season | trade (both sides, including its `next_weeks` numbers), team check (head-to-head, any category list, points), outlook (each week it simulates), roto (team check, waiver and trade) |

- The roster and the candidates in one answer are always valued on the same basis, so a move compares like with like.
- The outlook plays out the rest of the season, so its weekly matchups use `rest_of_season`, not `pickup`.
- Roto waiver uses `rest_of_season` too: roto has no weekly matchup and an add counts for the rest of the season.
- Past seasons: only last season, only while this season has fewer than 30 games, and alone when he has no game this season. Never a three-season average.
- The league baseline (means and spreads for the z-scores) and the simulated benchmark league are unchanged: they describe the league, not one player.
- Every answer states the basis: an assumption line per tool, and each player's `basis` (parts, games in each, projected MPG, confidence, `role_change`) in `players_basis`, `add_basis` for waiver moves and `players[].basis` in the team check.

## Old snapshots

A file without the splits loads as before. Both bases then use the season to date (plus last season while the season is short) and the assumption line says the file has no recent splits. On 2025-26 this fallback still beats the three-season estimate for both horizons (docs/recent-form.md); for roto's rest of season it is 3% worse than roto's former blend until the splits are published.

## Consequences

- Rankings move: a player whose minutes changed moves the most (Vucevic 68th → 248th by value on 2026-12-03).
- `estimateAverages` stays for tools and scripts that still ask for the three-season estimate, but no answer uses it.
- Roto's `ROTO_CURRENT_K` blend is retired from the projection; the constant remains for the roto back-test history.
