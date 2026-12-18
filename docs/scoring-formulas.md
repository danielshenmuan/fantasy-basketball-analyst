# Scoring formulas

The project has exactly two player numbers, plus two social scores. Decided with Daniel on 2026-12-11 (issue #127, [ADR 0006](adr/0006-fantasy-value-and-ranking.md)). Terms are in [GLOSSARY.md](../GLOSSARY.md).

| Name | Question it answers | Built from | Weights | Used for | Lives in |
|---|---|---|---|---|---|
| **Fantasy Value (FV)** | How much does this player help a team? | per-game averages (analyses: rest-of-season form; one game: the box score) | fixed table, below | every analysis: matchups, team check, trades, waivers, lineups, draft help; the per-game `z_score` | engine `scoring.ts` (`FV_WEIGHTS`, `fantasyValueOf`) |
| **Fantasy Ranking (FR)** | Who has been best over this stretch? | the games inside a window only | FV of the squashed z (above 1: 1 + ln z) minus the worst category | the ranking lists (1D, 7D, 14D, 30D, season; average and total); draft help's simulated leaguemates | engine `rank.ts`; nba_api `rankings.json`, `nba_data.player_rankings` |
| **Social score** | Who had the best night (爆氣榜)? | one box score | own hand-tuned weights, fixed constants | social posts | nba_api `v_player_daily_game_stats_social` |
| **Cold score** | Who had the worst night (爆胎榜)? | one box score | own hand-tuned weights, fixed constants | social posts | same view |

FV is never used to rank players, and FR is never used inside an analysis. Decided 2026-12-16 (issue #129, ANA-129): keep both as they are. Fantasy Ranking as a draft list lost 7.5 points of H2H matchup win rate to Fantasy Value in all three back-test seasons, so it stays a ranking only. Still open (tracked on issue #11): whether draft help's simulated leaguemates draft by Fantasy Ranking or Fantasy Value.

**Removed** (2026-12-11): the "headline Fantasy Value" (turnovers at 0.2, `DEFAULT_TO_WEIGHT`), the plain equal-weight sum that ordered players inside the engine, the nightly rankings' Python port, and the frozen-constant per-game `z_score` (means 11.69 / 7.23 ... from the SportsBlaze era).

## Shared building block: category z-score

z = (value - mean) / std for each of the nine categories (PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO), so every z reads "higher is better":
- Counting stats: (avg - mean) / std.
- FG% and FT%: shooting impact = (made / attempted - pool pct) x attempts, where pool pct = the pool's total made / total attempted (every league, custom categories too; Daniel, 2026-12-13), divided by the std of that impact in the pool. A high-volume shooter moves the needle more. No attempt, no impact.
- TO: -(avg - mean) / std.
- Division by 0 gives 0.

The mean and std come from a **pool** of players, population std (`buildBaseline`). Which pool depends on the number: analyses use your league's teams x roster spots (section 1), the ranking lists use every player who meets the window's game minimum (section 2).

## 1. Fantasy Value (FV)

```
FV = 1.0 x zPTS + 1.0 x zREB + 1.0 x zAST + 0.9 x z3PM + 0.9 x zBLK + 0.7 x zSTL + 0.7 x zTO
   + 0.7 x [(FG% - pool FG%) x FGA] / std of that impact in the pool
   + 0.7 x [(FT% - pool FT%) x FTA] / std of that impact in the pool
```

**FG% and FT% are weighted by attempts**, in Fantasy Value, Fantasy Ranking and the per-game `z_score` alike (one function, `categoryZ`). Example on the default yardstick (pool FG% 47.2%, impact std 0.59): a player shooting 55% on 18 attempts a game gets (0.55 - 0.472) x 18 / 0.59 = +2.4, so +1.7 after the 0.7 weight. A player shooting the same 55% on 4 attempts gets +0.5, so +0.4.

**The weights** are one fixed table (`FV_WEIGHTS`). They started from measured skill-vs-luck weights: for each category, the spread between players divided by the square root of (spread² + one player's share of the weekly luck), so a category whose weekly gaps are mostly luck counts less. On the 2025-26 pool that gave PTS 1.0, REB 1.0, AST 1.0, 3PM 0.9, BLK 0.9, FG% 0.6, FT% 0.6, STL 0.6, TO 0.8. Those were rounded to one decimal, and Daniel set STL, FG%, FT% and TO to 0.7. Leagues with categories outside the nine weight those at 1.

**Yardstick in analyses** (`leagueBaseline`): your league's pool (teams x roster spots), last season blended with the season in progress at w = g / (g + 40), g = most games anyone has played this season. Players are valued on their rest-of-season form ([ADR 0004](adr/0004-current-form-basis.md)).

**Early season: last season fades out per stat** (issue #211, Daniel's decision Dec 18, back-tested). Each per-game stat is w x this season + (1 - w) x last season, with w = games this season / G, capped at 1: G = **15** for points, rebounds, assists, turnovers, minutes and the shot volumes; G = **25** for steals, blocks and threes. FG% and FT% shrink toward last season by this season's attempts: w = A / (A + 250) for FG%, A / (A + 75) for FT%. Last season stops counting at 30 games this season; with no game this season it is the whole estimate. "This season" is the current-form blend of the season and its recent windows. **Rookies** (issue #212): last season's average player (mean per-game line of last season's 20+ game players) through fantasy week 2, then that average is the prior of the same fade. Points leagues use the league's own point values instead of FV.

**Per-game fantasy score** (`z_score` on every game row of `v_player_daily_game_stats`): the FV of that one game's line, on the default league's yardstick (12 x 13) of the latest night, read from `nba_data.fantasy_baseline`. The nightly job writes that row by running the engine itself. Every piece is linear, so a player's average `z_score` over any games equals the FV of his average line in them.

## 2. Fantasy Ranking (FR)

```
FR = FV(squashed z) - min over the nine categories of (weight x squashed z)        ("Minus 1"; turnovers can be the one dropped)
squashed z = z                 if z <= 1        (negatives unchanged)
           = 1 + ln(z)         if z > 1         ("log above 1", issue #189, Daniel 2026-12-17)
```

**The squash is for Fantasy Ranking only.** Fantasy Value and every analysis use the raw z. Why: one rare stat should not carry a player. Examples: z 1.5 becomes 1.41, z 2 becomes 1.69, z 4 becomes 2.39, z 8 becomes 3.08. A shot-blocking centre with a blocks z of 3.94 counts 2.37 (x 0.9 = 2.13) instead of 3.94 (x 0.9 = 3.55). The listed `z` columns and `fantasy_value` stay raw; `fantasy_ranking` uses the squashed z. Chosen from the options compared with DURANT and DURANT H2H: closest of the simple squashes to both (average rank gap 2.4 to DURANT H2H, 4.5 to DURANT, from 6.8 and 7.7) and +6.7 points of matchup win rate against plain FV in the draft back-test (one season carries most of the gain).

**Backward-looking only.** Only the games inside the window count: no last-season blend, no projection. A player with no game in the window is not listed.

**Lists** (precomputed nightly in `rankings.json` and `nba_data.player_rankings`):

| Window | Average list | Total list | Minimum games |
|---|---|---|---|
| 1D (last day) | per-game line of the day | same (one game) | 1 |
| 7D | per-game averages over the last 7 days | sums over the 7 days | 1 |
| 14D | same over 14 days | sums | 1 |
| 30D | same over 30 days | sums | 1 |
| Season | season to date per game | season sums | 5 |

- **Yardstick per list:** every player who meets that window's game minimum (no top-156 cut), rebuilt for every window and for the average and total lists separately. A wider pool has lower averages, so scores are larger than on a 156-player pool; the order moves little (season, Dec 2026 data: 43 of the top 50 are the same, a player moves 5.5 places on average).
- Players under the minimum are listed with rank NULL. Each row carries rank, FR, FV, the dropped category and the nine z-scores.
- The 5-game floor is for the Season list only (Daniel, 2026-12-12); the 1D, 7D, 14D and 30D lists need 1 game.

**Draft help** uses both numbers: the shortlist and your own later picks by FV, the simulated leaguemates by FR (what a ranking list shows them).

## 3. Social score (爆氣榜)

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

## 4. Cold score (爆胎榜)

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

## Where the numbers differ

| | Fantasy Value | Fantasy Ranking | Social score | Cold score |
|---|---|---|---|---|
| Yardstick | league pool, blended between seasons (analyses); default 12 x 13 (per game) | every player at the window's game minimum, no blend | fixed constants | fixed constants |
| PTS, REB | 1 | 1 (minus the worst) | 1 | 1 |
| AST | 1 | 1 | 1 | 0.5 |
| 3PM | 0.9 | 0.9 | 0.5 | 0.5 |
| BLK | 0.9 | 0.9 | 0.5 | 0.25 |
| STL | 0.7 | 0.7 | 0.5 | 0.25 |
| FG% | 0.7 (impact) | 0.7 (impact) | 1 x FGA/20 | 1.5 x FGA/20 |
| FT% | 0.7 (impact) | 0.7 (impact) | 1 x FTA/8 | 1 x FTA/8 |
| TO | -0.7 | -0.7 | -0.2 | -0.5 |
| Fouls | - | - | - | -0.15 per foul above 3 |
| Drops a category | no | the worst one | no | no |

## Back-test behind the choice

Final comparison, 2026-12-16 (issue #129, ANA-129). Simulated 12-team H2H drafts: 6 teams draft by one list, 6 by the other, 200 leagues for each of three season pairs (rank on seasons up to Y, score on Y+1). Numbers are the other list minus ours, in points of H2H matchup win rate, averaged over the three seasons. Scripts and raw output: project files `analysis/durant-backtest/final-2026-12-16/`.

| Draft list | vs Fantasy Value | vs Fantasy Ranking |
|---|---|---|
| DURANT (rebuilt from the article) | -0.6 (a tie; swings -7 to +11 by season) | +2.6 |
| DURANT H2H | +0.5 (a tie) | +5.2 |
| Fantasy Ranking | -7.5 (below in 3 of 3) | - |
| Old equal weights | -11.8 | |
| Unrounded measured weights | +2.0 | |

Reading: Fantasy Value ties DURANT and DURANT H2H, so nothing from DURANT is adopted. Fantasy Ranking is a ranking, not a draft list: dropping the worst category hides a weakness the team still has to carry, so decisions use Fantasy Value. Daniel kept Minus 1 for the ranking because it matches how players are judged (a great player with one weak category). DURANT publishes no data, so its numbers are our rebuild from the article.
