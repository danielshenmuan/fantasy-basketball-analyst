# Scoring formulas

The project scores players in several different ways. They look alike (all are sums of z-scores) but they answer different questions, use different yardsticks and weigh turnovers differently. This page lists each one with its exact formula, where it lives, and how it differs from the others. Checked against the code on 2026-12-10 (analyst `main` 3abc87a, nba_api `main` after PR 76, fantasy-survivors-social `main` 6b263e2).

Nothing on this page changes a formula. Terms are defined in [GLOSSARY.md](../GLOSSARY.md).

| Score | Question it answers | Unit | Yardstick (mean / std) | TO weight | Lives in |
|---|---|---|---|---|---|
| **Ranking value** | How good is this player for a team in this league? | per-game averages (season or form estimate) | the league's rosterable pool, blended across seasons | 1 | analyst `engine/src/fantasyValue.ts` (`categoryZ`), `baseline.ts`, `analyze.ts` |
| **Measured value** (draft help) | Which available player should I draft for an H2H league? | per-game averages | ranking value's yardstick for the league | measured weight | analyst `engine/src/draft.ts` (`measuredWeights`) |
| **Player rankings** (nightly table) | Who are the top players season-to-date and over the last 7 / 14 / 30 days? | per-game averages in the window | ranking value's yardstick for a default 12 x 13 league | 1 | nba_api `jobs/rankings.py` -> `rankings.json`, BigQuery `nba_data.player_rankings` |
| **Headline Fantasy Value** | One league-agnostic number for a player | per-game averages | whatever baseline the caller passes | 0.2 | analyst `fantasyValue()` (default options) |
| **Fantasy score** (`z_score`) | How good was this one game? | one box score | fixed constants | 0.2 | nba_api `jobs/espn_ingest.py` (`add_zscores`), column `z_score` in `player_daily_game_stats_espn` / `v_player_daily_game_stats` |
| **Season z-total** (API) | How good is this player this season, and lately (last 5)? | per-game season / last-N averages | all players with minutes that season | 1 | nba_api `api/service/player_baselines.py` (`GET /v1/player_baselines`) |
| **Social score** | Who had the best night (爆氣榜)? | one box score | fixed constants (same as fantasy score) | 0.2 | nba_api `infra/bq/ddl/v_player_daily_game_stats_social.sql` |
| **Cold score** | Who had the worst night (爆胎榜)? | one box score | fixed constants (same as fantasy score) | 0.5, plus fouls | same view |

The weekly matchup simulation is not a player score: it turns rosters into "you win about N% of weeks" from per-game averages, game counts and measured luck. See [matchup-simulation.md](matchup-simulation.md).

## Shared building block: category z-score

Every score starts from a z-score per category: z = (value - mean) / std. The nine categories are PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO. What changes between scores is (a) where the mean and std come from, (b) how FG% and FT% are scaled by attempts, and (c) the weight of each category, above all turnovers.

## 1. Ranking value (the engine)

**Purpose.** The value the Fantasy Analyst plugin gives a player: it orders lineups, waiver candidates, trade search and the team check, and feeds the simulated typical opponents. Answers "how much does this player help a team in *this* league?"

**Yardstick** (`buildBaseline`, `engine/src/baseline.ts`):
- Pool = the top `teams x roster_spots` players by total minutes (`gp x mpg`) of the reference season (for a 12-team, 13-spot league, the top 156). Design "M2": cameo players cannot move the mean, so a z reads "better than the average rostered player".
- Per-category mean and **population** std over that pool, equal weight per player, per-game averages.
- FG% / FT% = made / attempted for each player (`shootingPct`, issue #59); a player with no attempt is left out of the mean.
- Shooting "impact" = (pct - pool mean pct) x attempts per game; its std over the pool is `s_fg_imp` / `s_ft_imp`.
- **Season blend** (`blendBaselines`, decision D1): once the current season has enough players, every mean and std is (1 - w) x last season + w x this season, with w = g / (g + 40) (`BLEND_K = 40`), g = most games any player has this season. 0 on opening night, 0.5 at 40 games.

**Per-category z** (`categoryZ`, `engine/src/fantasyValue.ts`):
- Counting (PTS, REB, AST, STL, BLK, 3PM): (avg - mean) / std.
- FG%: ((pct - mean pct) x FGA per game) / `s_fg_imp`; FT% the same with FTA. A high-volume shooter moves the needle more.
- TO: -(avg - mean) / std, so every z reads "higher is better".
- Division by 0 or a missing std gives 0.

**Value** = sum of the nine z-scores, **every weight 1** (turnovers in full, as a standard nine-category league scores them). See `analyze.ts` (`value: CATEGORIES.reduce(... + z[c])`) and `assess.ts`.

**What it is computed on.** A player's estimated per-game averages: last seasons and current form, per [ADR 0004](adr/0004-current-form-basis.md) and [recent-form.md](recent-form.md). Leagues with another category list use the same method over their own categories (`anycat.ts`, [ADR 0001](adr/0001-any-category-engine.md)); points leagues use the league's own point values instead.

## 1b. Measured value (draft help, ADR 0005)

**Purpose.** Draft help's shortlist order in head-to-head category leagues ([ADR 0005](adr/0005-draft-help.md), [draft-help.md](draft-help.md)). The same per-category z-scores as the ranking value, but each category is weighted by how much of a weekly gap in it is skill rather than luck:

```
weight(c) = spread(c) / sqrt(spread(c)^2 + luck(c)^2),   then divided by the largest weight (strongest category = 1)
measured value = sum over categories of weight(c) x z(c)
```

spread = the league baseline's between-player std; luck = the engine's measured weekly base-stat luck for a typical team (13 average pool players, 3.4 games each), brought to per player per game (`measuredWeights`, `engine/src/draft.ts`). Points leagues use fantasy points per game instead. The output also gives the **plain value** (equal weights, the ranking value / nightly rankings method), which the simulated leaguemates draft by. `rankings.json` stays plain value.

## 2. Player rankings (nightly table, nba_api PR 76)

**Purpose.** A stored top-N list so "who are the top 25?" needs no on-demand computation. Season to date and last 7 / 14 / 30 days.

**Formula.** The ranking value above, ported to Python (`jobs/rankings.py`) and pinned to the engine by a golden test (`tools/test_rankings.py`):
- Default league 12 teams x 13 spots (`POOL_SIZE = 156`), blended baseline (w = g / (g + 40)).
- **One baseline for every window**, so a player's last-7 value is comparable with his season value.
- Each window values the player on his per-game averages in that window only (no blend, no projection).
- Ranked when he has at least ceil(max games in the window / 2) games; everyone else is listed with rank NULL.

**Where.** Written nightly by `jobs/snapshot_export.py` to `gs://fantasy-survivors-analyst-data/rankings.json` and BigQuery `fantasy-survivor-app.nba_data.player_rankings` (partition `as_of`, `time_window` = `season | last7 | last14 | last30`, `value` + nine `z_*` columns). Goes live after `jobs/deploy_espn_jobs.sh` is run. If the engine's baseline or z code changes, regenerate the golden.

## 3. Headline Fantasy Value (engine, league-agnostic)

`fantasyValue(averages, baseline)` with no options: the same `categoryZ`, summed with weight 1 for every category except **TO at 0.2** (`DEFAULT_TO_WEIGHT`). Reason in the code: turnovers correlate 0.82 with assists and 0.80 with shot attempts, so full weight mostly re-penalises usage. League-aware calls pass the league's weights (`opts.weights`, `opts.toWeight`). The code comment notes that with `toWeight: 1` and the API's baseline it reproduces the API's `z_total_season` (section 5).

The plugin's ranking paths call `categoryZ` and sum with weight 1 directly; `fantasyValue()` is exported for library use and tests. It sets the same turnover weight (0.2) as the per-game fantasy score below, which is the reason the two are kept in step (comment in `jobs/espn_ingest.py`).

## 4. Fantasy score (per-game `z_score`)

**Purpose.** A single game's value, stored on every row of the daily box-score table. Used for game logs (`/v1/player_time_series`), the default `/v1/daily_leaders?rank_by=fv`, and as the base the social score was derived from.

**Formula** (`add_zscores`, `jobs/espn_ingest.py`; the SportsBlaze fallback view recomputes it the same way):

```
z_score = (PTS - 11.69)/7.23 + (REB - 4.32)/2.51 + (AST - 2.76)/2.09
        + (STL - 0.75)/0.38 + (BLK - 0.50)/0.45 + (3PM - 1.28)/0.95
        + (FG% - 0.47)/0.082 x (FGA / 20)
        + (FT% - 0.75)/0.124 x (FTA / 8)
        - 0.2 x (TO - 1.33)/0.85
```

rounded to 3 decimals. The means and stds are **fixed constants** (`WEIGHTED_MEAN`, `WEIGHTED_STD`, carried over from the SportsBlaze-era ingest so old and new rows stay comparable); they are not recomputed per season. Turnover weight 0.2 since 2026-10-09 (Daniel; the SportsBlaze code used 1.0).

## 5. Season z-total (API, `/v1/player_baselines`)

**Purpose.** One player's season and last-N (default 5) category z-scores, totals and the delta between them, for the API and Custom GPT.

**Yardstick** (`league_pg_stats_by_season`, built by `infra/bq/sql/create_league_pg_stats_by_season.sql`): per-game averages of **every player with minutes > 0** that season (no pool cut), population std. FG% / FT% are the **average of per-game percentages**, not made / attempted. Impact std as in the engine.

**Formula** (`api/service/player_baselines.py`): per category the same shape as `categoryZ` (counting z; FG% / FT% impact x attempts / impact std). The API returns the raw turnover z (more turnovers = higher), and the total subtracts it:

```
z_total_season = zPTS + zREB + zAST + zSTL + zBLK + z3PM + zFG% + zFT% - zTO      (TO weight 1)
z_total_l5     = the same on the last-N games;  z_total_delta = z_total_l5 - z_total_season
```

(`api/service/zscore.py` holds an older notebook version with 2021-22 constants and FGA/FTA normalisers 10.213 / 2.575; nothing in the live API imports it.)

## 6. Social score (爆氣榜)

**Purpose.** Ranks every social post: the 爆氣榜, the banner's best performer (always the 爆氣榜's #1) and the 自由市場 level. Internal only: it never appears in a post. Decided with Daniel 2026-10-26 because a 9-point, 4-steal night scored as a huge fantasy score but does not read as 爆氣.

**Formula** (`v_player_daily_game_stats_social.sql`): the fantasy score with **steals, blocks and 3-pointers at half weight**; everything else unchanged.

```
social_score = (PTS - 11.69)/7.23 + (REB - 4.32)/2.51 + (AST - 2.76)/2.09
             + 0.5 x (STL - 0.75)/0.38 + 0.5 x (BLK - 0.50)/0.45 + 0.5 x (3PM - 1.28)/0.95
             + (IFNULL(FG%, 0) - 0.47)/0.082 x (FGA / 20)
             + (IFNULL(FT%, 0) - 0.75)/0.124 x (FTA / 8)
             - 0.2 x (TO - 1.33)/0.85
```

**How the post uses it** (`/v1/daily_leaders`, n8n workflow in fantasy-survivors-social): `mode=best&rank_by=social&limit=8&min_minutes=20&low_owned=3`. Top 8 by social score, plus a 低持有專區 of 3: the best nights from players under 50% ownership with social score >= 3 (if fewer qualify, the main list grows).

## 7. Cold score (爆胎榜)

**Purpose.** Ranks the 爆胎榜 and the cold banner. Decided with Daniel 2026-11-05: a bad shooting night, turnovers or foul trouble must not be hidden by assists, steals or blocks.

**Formula** (same view):

```
cold_score = (PTS - 11.69)/7.23 + (REB - 4.32)/2.51
           + 0.5 x (AST - 2.76)/2.09 + 0.25 x (STL - 0.75)/0.38 + 0.25 x (BLK - 0.50)/0.45 + 0.5 x (3PM - 1.28)/0.95
           + 1.5 x (IFNULL(FG%, 0) - 0.47)/0.082 x (FGA / 20)
           + (IFNULL(FT%, 0) - 0.75)/0.124 x (FTA / 8)
           - 0.5 x (TO - 1.33)/0.85
           - 0.15 x max(PF - 3, 0)
```

Lowest first. **Filters** (`/v1/daily_leaders?mode=worst&rank_by=cold`; values from the n8n "Get cold leaders" URL):
- Minutes >= 20.
- Ownership floor `min_roster_pct=50` (API default for worst mode is 20; raised to 40, then 50 on 2026-11-22). Unknown ownership counts as 0.
- **Standout exclusion** (2026-11-13): drop anyone with 15+ points, 8+ rebounds or 6+ assists (`standout_pts=15&standout_reb=8&standout_ast=6`).
- Fewer than 4 players left: no cold post that night.

## Where they differ

**Ranking value vs fantasy score**, the two the project calls "how good is this player":

1. **Baseline.** Ranking value is measured against the league's rosterable pool (top teams x spots by minutes), recomputed from the data and blended between seasons. Fantasy score uses fixed constants from the SportsBlaze era. The API season z-total uses a third yardstick: every player who played, unweighted, with per-game-averaged FG% / FT%. So the same averages give different numbers in each.
2. **Turnover weight.** Ranking value and the nightly rankings count TO at 1 (as a nine-category league does). Fantasy score and the headline Fantasy Value count it at 0.2. The API season z-total counts it at 1.
3. **Shooting scale.** Ranking value scales FG% / FT% by attempts and divides by the pool's impact std. Fantasy score divides by a fixed pct std and multiplies by FGA / 20 and FTA / 8.
4. **Unit.** Ranking value is on per-game averages over a season or window; fantasy score is one game.

**Social and cold score vs fantasy score.** Same constants and shooting scale as the fantasy score; only the weights change.

| Category | Ranking value | Fantasy score | Social score | Cold score |
|---|---|---|---|---|
| PTS, REB | 1 | 1 | 1 | 1 |
| AST | 1 | 1 | 1 | 0.5 |
| STL, BLK | 1 | 1 | 0.5 | 0.25 |
| 3PM | 1 | 1 | 0.5 | 0.5 |
| FG% | 1 (impact) | 1 x FGA/20 | 1 x FGA/20 | 1.5 x FGA/20 |
| FT% | 1 (impact) | 1 x FTA/8 | 1 x FTA/8 | 1 x FTA/8 |
| TO | -1 | -0.2 | -0.2 | -0.5 |
| Fouls | - | - | - | -0.15 per foul above 3 |

## Open question: should ranking value and fantasy score be unified?

**Direction (Daniel, 2026-12-10): ranking value and fantasy score should be the same formula.** Intended to be unified; not yet implemented. Everything above describes today's behavior. What is still open is *which* baseline and turnover weight the unified score uses, and whether it takes measured category weights (below). Unification will be its own issue.

- They differ in the two ways above that matter most: the **baseline** (league pool, blended, vs fixed constants) and the **turnover weight** (1 vs 0.2).
- The nightly player rankings table (section 2) now gives a stored, per-window ranking value. It could serve the "how good is this player lately" question the per-game fantasy score is often used for.
- Backtest (Dec 2026, [Our ranking vs DURANT](https://claude.ai/artifact/UaLgCdB3i9xQ9GLNt6MMjM); script in the project files, `analysis/durant-backtest/`): list accuracy is about a tie with DURANT (rank correlation ~0.69 vs 0.68), but in a simulated H2H draft our equal-weight z-sum wins 44% of matchups vs DURANT 52%. Equal weights with full turnover weight overvalue low-volume specialists. **Measured category weights** (luck-adjusted, from the engine's measured weekly luck) beat equal z-score weights for H2H drafting by about 12 points in all 3 seasons tested. Draft help now uses them (section 1b, ADR 0005); the ranking value, nightly rankings and fantasy score do not.
- Any change to the engine's baseline or z code also needs the rankings golden regenerated (`tools/test_rankings.py` in nba_api).
