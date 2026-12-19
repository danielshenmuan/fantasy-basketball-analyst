# Current form: the measured weights (issue #45)

> **Superseded (Dec 18, ANA-223 / ANA-224, [ADR 0008](adr/0008-weighted-per-game-value.md)).** Players are now valued on one weighted average of per-game stats: last 7 days 0.5, last 14 days 1, last 30 days 1, this season 1, last season 1, two seasons ago 0.5, any source with fewer than 3 games left out and the rest rescaled. The minutes x per-minute model, its weights and issue #211's fade below are kept as the record of the earlier model and its back-test. The role-change flag (below) still runs as described.

Before #45 every player was valued from his last three completed seasons; this season was ignored except for players with no completed season. A veteran whose role shrank was overrated: Nikola Vucevic, a 12.9-minute backup on 2026-12-03 (28.4 MPG in 2025-26), was the streaming plan's #1 add. This page records how players are valued now and the back-test behind each number. The code is `engine/src/recent.ts`; which tool uses which basis is in [ADR 0004](adr/0004-current-form-basis.md).

## Data

The nightly snapshot carries, per player, last-7, last-15 and last-30-day splits of the season in progress: games, MPG, the per-game averages and the made/attempted counts the season block has (`players[].recent.last7|last15|last30`, top-level `recent` with the dates). Season-to-date MPG is the season line's `mpg`. Game logs stay unpublished. A file without the splits still loads: players are then valued on their season to date (plus last season while it is short), and every tool's assumptions say so.

## The model

Minutes and per-minute production are blended separately, each a games-weighted average over the windows:

    minutes = Σ a_k · games_k · mpg_k / Σ a_k · games_k
    rate    = Σ b_k · games_k · stat_k / Σ b_k · games_k · mpg_k        estimate = rate × minutes

The windows overlap (the last 7 days are inside the last 15 and the season), so a game in the last 7 days counts with a_last7 + a_last15 + a_season. Weighting by games is the shrinkage toward the season: a window with one or two games moves the estimate little. FG% and FT% are the blended made over the blended attempted (issue #59), never a blend of percentages.

| | minutes `a` (per game) | per-minute rates `b` (per game) |
|---|---|---|
| **Pickups** (waiver, streaming, this week's matchup and daily lineups) | last 7: **8**, last 15: **8**, season: **1** | last 7: **0.25**, season: **1** |
| **Rest of season** (trades, team check, outlook, roto) | last 7: **2**, last 15: **2**, last 30: **2**, season: **1** | season: **1** |

Effective weight of one game in the pickup minutes: 17 if it was in the last 7 days, 9 if 8 to 15 days ago, 1 if older. For trades: 7, 5, 3 and 1.

**Last season** (issue #211, Dec 18; before it, a weight of 0.5 per game, at most 40 games, in the blend): this season's current-form estimate is blended on its own, then each stat fades from last season's per game to it on a fixed schedule, w = min(1, games this season / G): G = **15** for volume stats and minutes, **25** for steals, blocks and threes. FG% and FT% shrink toward last season by this season's attempts, w = A / (A + 250) and A / (A + 75); made shots are then attempts x rate. Last season is read only while this season has fewer than **30** games. With no game this season it is the whole estimate (the most recent completed season, one season only). Never an average of several seasons. Back-test (game logs 2023-24 to 2025-26, first 30 team games, 5,379 player-weeks, next week's per game): z-sum MAE 3.461 against 3.481 for the old rule (the fitted g / (g + k) form, 3.453, was 0.2% better; Daniel chose the fixed schedule as simpler). Results on issue #211.

**Rookies** (issue #212, Daniel's decision Dec 18): a player with no completed NBA season counts as **last season's average player** (the mean per-game line of last season's players with 20+ games; FG% and FT% from the mean made over the mean attempted) through the end of fantasy week 2 (week 1 is the Monday-to-Sunday week holding the league's first day, `league.season_start`, Yahoo's start_date), whatever his first games show. After that the average player is his "last season" and his own games fade in on the schedule above. Without a start date only the fade applies. Applied to rostered players in the team check (your roster and every leaguemate's in the league rank); waiver and trade pools are unchanged, so no unknown rookie is suggested at an assumed value. `basis.rookie` (`counted_as` "average" or "fading", `until`) records it, and the card names rookies counted as average with the day.

**Confidence**: high with 30+ games this season; medium with 15+ games, or fewer games backed by last season; low otherwise (last season only, or a few games and no completed season). A player with no completed season needs 5 games this season, as before.

**Few games this season** (issue #60): once teams have played 5 games (the most games any player has this season), a player with fewer than 5 is valued mostly on last season: with 1 game this season, last season carries 14 of 15 parts of his volume stats and 24 of 25 of his steals, blocks and threes (issue #211; before it, 0.5 x up to 40 games against 1). His confidence is **low** and `basis.few_games` is set, with `season_mpg` (his minutes this season). Before teams reach 5 games every player is in that position, and nothing changes. The weights do not change: this is a flag, not a new valuation. Trades use it: a received player like that is flagged on the trade or offer (`low_confidence`), and the offer search lists his swap apart in `near_misses` (`reason` `low_confidence`) instead of as an offer, unless the request sets `include_low_confidence`. The flag names the projection when it is 10 MPG or more away from his minutes this season ("1 game this season (13 min, projected 27.7): value is mostly last season's"). Kevin Porter Jr. on 2026-12-04 (1 game, 13 min; 38 games at 33.2 min in 2025-26) was the issue's headline offer for Brandon Miller; his swap is now listed apart with that line.

**Missed last season** (issue #96): when last season has fewer than 20 games (he missed it), the prior is the most recent season up to two back with 20+ games, in the same fade last season would get (issue #211), never an average of seasons. While he is back from that, a recent window with fewer than 3 games is left out: those are ramp-up games, not a trend. `basis.missed_season: {season, from}` records it and team check's note says "Missed 2025-26: valued from 2024-25 and 5 games this season." Tyrese Haliburton on 2026-12-04 (no 2025-26, 66 games in 2024-25, 5 games this season, last 7/15/30 days one 16-minute game) was valued on this season only at 22 MPG; he is now valued at 32 MPG, 9.1 AST and 1.3 STL. Not back-tested: the 2025-26 log set has too few such players to measure.

**Role change** (`role_change: {from_mpg, to_mpg, window, vs}`): with 30+ games this season, the last 7 days (2+ games) or last 15 days (4+ games) against the season to date; before that, those windows and the season to date (**2+ games**, 5+ before #60; see the threshold table) against last season. Flagged when the minutes moved by **10 MPG** or more; the most recent window that moved is reported. A player with no last season (a rookie, issue #62): the last 7 / 15 days against his earlier games this season (the window's games left out, when 5+ are left; `vs: "earlier"`), else against the season to date. Increases are flagged as well as drops. The new minutes feed the projection: the flag only says so.

Each player's `basis` in the output names the parts used (`"last7+last15+season+2025-26"`), the games in each, the projected MPG, the confidence and any role change.

## Back-test

`engine/scripts/recency-backtest.ts`, 2025-26 game logs (players with 10+ MPG this season or in the last 15 days, or last season while the season is young). At every Monday each player is estimated from information before that Monday only, exactly the numbers the snapshot carries, and compared with what he did: per-game production in the next week (pickups) or over the rest of the season (trades, Mondays from 3 Nov to 16 Mar). Error is the sum over the nine standard categories of the squared per-game error in league standard deviations (FG% and FT% as impact: made − league rate × attempts), weighted by games played in the target. Weights were fitted by coordinate descent on a log grid; fitting on odd weeks and scoring even weeks (and the reverse) gives the same error to the second decimal, so the fit does not overfit.

| Model | Pickups: next week (8,304 player-weeks) | | Trades: rest of season (8,399) | |
|---|---|---|---|---|
| | 9-cat error | minutes error | 9-cat error | minutes error |
| Three seasons (engine before #45) | 14.168 | 2.951 | 4.261 | 2.110 |
| Roto blend before #45 (3 seasons + season, k = 30) | 12.703 | 1.954 | 3.166 | 1.361 |
| Season to date (+ last season while short): **fallback for old snapshots** | 12.676 | 1.689 | 3.261 | 1.194 |
| One blend of per-game stats over the windows | 12.592 | 1.520 | 3.225 | 1.102 |
| **Minutes and rates blended separately (chosen)** | **12.369** (holdout 12.372) | **1.236** | **3.113** (holdout 3.117) | **0.960** |

Minutes error is in league standard deviations of MPG (4.46), squared. The chosen model cuts the pickup error by 12.7% and the trade error by 27% against the three-season estimate, and halves the minutes error or better.

Where it matters most, by the change in minutes between the last 15 days and the baseline (pickups):

| Minutes change | player-weeks | three seasons | season to date | chosen |
|---|---|---|---|---|
| under 4 MPG | 4,551 | 14.388 | 13.013 | 12.985 |
| 4 to 8 MPG | 1,878 | 13.167 | 11.680 | 11.230 |
| 8+ MPG | 1,566 | 14.773 | 12.717 | 11.687 |

What the fit says against the owner's starting spec: heavy weight on the last 7 days is right **for minutes**; for production per minute the season (and last season) predicts the next week better, and the last 7 days get only a small weight (0.25). The last 15 days weigh as much as the last 7 for minutes. For trades the last 30 days weigh as much as the last 7 and 15.

### Last season: the cutoff

Error at each cutoff (games this season after which last season is dropped), with the per-game weight refitted at each:

| cutoff (games) | 1 | 5 | 10 | 15 | 20 | 25 | **30** | 40 | 60 | never |
|---|---|---|---|---|---|---|---|---|---|---|
| pickups | 13.473 | 12.895 | 12.643 | 12.518 | 12.440 | 12.394 | **12.370** | 12.321 | 12.290 | 12.284 |
| trades | 4.461 | 4.078 | 3.619 | 3.367 | 3.241 | 3.160 | **3.113** | 3.067 | 3.044 | 3.042 |

The curve has no knee: last season keeps helping a little all year. The owner's rule (no past season once there is enough data this season) needs a cutoff, so it is a choice: **30 games** (about mid-December). That costs 0.7% of pickup error and 2.3% of trade error against never dropping last season. Measured weight at that cutoff: 0.5 per game. Keeping last season out of the minutes and in the rates only was slightly worse (12.42 at 30 games), so it feeds both.

### Role change threshold

Share of flagged player-weeks whose next-week minutes were nearer the new level than the old one:

| change ≥ (MPG) | 6 | 7 | 8 | 9 | **10** | 11 | 12 |
|---|---|---|---|---|---|---|---|
| last 7 days vs season (2+ games) | 0.580 | 0.592 | 0.604 | 0.631 | **0.686** | 0.701 | 0.766 |
| last 15 days vs season (4+ games) | 0.650 | 0.657 | 0.655 | 0.681 | **0.709** | 0.729 | 0.767 |
| last 7 days vs last season | 0.682 | 0.705 | 0.714 | 0.727 | **0.755** | 0.778 | 0.782 |
| last 15 days vs last season | 0.744 | 0.769 | 0.778 | 0.791 | **0.804** | 0.816 | 0.822 |
| season to date (5+ games) vs last season | 0.757 | 0.769 | 0.788 | 0.804 | **0.814** | 0.827 | 0.852 |

Rule: the smallest change at which every comparison holds at least two times in three, at that size and above: **10 MPG** (at 9 the last-7-days comparison holds 63%).

Season to date against last season with fewer games (issue #60, same back-test; rows re-run on 2026-12-04, the 5+ row reproduces the table above):

| games this season | change ≥ 6 | 8 | **10** | 12 | 14 | player-weeks at 10 |
|---|---|---|---|---|---|---|
| 1 | 0.588 | 0.552 | **0.542** | 0.611 | 0.571 | 24 |
| 2 to 4 | 0.660 | 0.700 | **0.802** | 0.808 | 0.818 | 91 |
| 5+ | 0.757 | 0.788 | **0.814** | 0.852 | 0.892 | 291 |

With 2 to 4 games a change of 10 MPG or more holds 80% of the time, as with 5+, so the season-to-date comparison now needs **2 games**. With 1 game it holds about half the time (24 cases), so one game is never flagged; the few-games note gives the minutes and the projection instead.

## With today's data

Local snapshot of 2026-12-03 (the exporter run without upload), ranked by nine-category value per game on the pickup basis among all players:

| | three seasons | current form |
|---|---|---|
| Nikola Vucevic | 68th | 248th; basis last7+last15+season+2025-26, 20.5 projected MPG, role change 28.4 → 12.9 (season vs last season) |

Biggest drops among the former top 150 include DeMar DeRozan (69th → 270th) and Deandre Ayton (90th → 341st); biggest rises include Day'Ron Sharpe (191st → 63rd), Jalen Smith (200th → 66th) and Paul Reed (232nd → 71st).

## Reproduce

    bq query --use_legacy_sql=false --format=csv --max_rows=100000 --project_id=fantasy-survivor-app \
      'SELECT player_id, game_id, game_date, team_abbr, minutes, fgm,fga,ftm,fta,fg3m,fg3a,oreb,dreb,ast,stl,blk,turnovers,pf,pts,reb
       FROM `fantasy-survivor-app.nba_data.v_player_daily_game_stats` WHERE season="2025-26" AND minutes > 0' > games.csv
    (cd nba_api/jobs && python snapshot_export.py --out prior.json --today 2025-10-15)
    cd engine && bun scripts/recency-backtest.ts games.csv prior.json --out results.json
