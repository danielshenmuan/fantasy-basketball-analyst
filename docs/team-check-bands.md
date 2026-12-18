# How team-check bands are computed

Season-long strength of a roster, category by category, against simulated leagues (`engine/src/assess.ts`, `engine/src/simulate.ts`).

1. Simulate many snake drafts of `teams x roster_spots` players (each pick is one of the best few remaining). Every player on each simulated team counts (since 2026-12-18, issue #209: before, only each team's best `lineup_slots` did). The user's whole active roster counts the same way, bench included; IL players are left out of the percentiles.
2. For every category, each simulated team gets a number; the roster's number is placed among them (its percentile). Bands: elite >= 85, strong >= 60, neutral >= 40, otherwise weak.
3. The number is the sum of the roster's category scores for PTS, REB, AST, STL, BLK, 3PM and TO.
4. **FG% and FT% are ranked by the team's rate** (made / attempted over the roster), since 2026-11-25 (issue #24). Before, they were the sum of attempt-weighted impact scores, which rewards shot volume: a team with many free-throw attempts at a mediocre rate could rank high. The weekly matchup compares made / attempted, so the band now agrees with it. A player with no data, or an empty slot, shoots like the average drafted player. Callers that give no made/attempted shots to `simulateBenchmark` (older code) still get the impact sum.

## Effect of the change (150 simulated-draft rosters, 13 slots, flat 3.4 games, typical opponents)

Correlation between team-check percentile and matchup win chance per category, before -> after: FT% 0.39 -> 0.98, FG% 0.96 -> 0.98; PTS, REB, AST, STL, BLK, 3PM, TO unchanged (0.98 to 1.00, bands and percentiles identical). Bands changed: FT% 94 of 150, FG% 17 of 150. "Weak" categories whose matchup win chance was 50% or more: 73 of 754 before, 0 of 680 after. Reproduce with `engine/scripts/band-vs-matchup.ts` (header has the command).

## Player FG% and FT% from made and attempted shots (issue #59, 2026-12-04)

The data file's `fg_pct` / `ft_pct` were the mean of each game's percentage, with games without an attempt counted as 0 (92% of free-throw entries off by more than 3 points). The team's own rate was already made / attempted, but each player's value, and so the simulated leagues' drafts and the league baseline, used the file's percentage: a player who rarely shoots free throws looked like a poor free-throw shooter. Every player percentage is now made / attempted (`engine/src/shooting.ts`); the file's percentage is only the fallback for data without made shots. The engine gives the same output on the file as it was and on the corrected one.

Same check, 100 simulated-draft rosters on the snapshot of 2026-12-04, before -> after: correlation between percentile and matchup win chance unchanged in every category (FG% 0.93 -> 0.93, FT% 0.99 -> 0.99, the others 0.97 to 0.99, within 0.01). The simulated leagues now draft by the corrected values, so percentiles move: bands changed for FT% in 51 of 100 rosters (mean percentile change 10 points), 3PM 29, PTS 24, TO 23, REB 21, AST 12, STL 6, FG% 4, BLK 2. "Weak" categories whose matchup win chance was 50% or more: 6 of 503 before, 6 of 519 after.
