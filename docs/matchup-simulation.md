# Weekly matchup simulation

How the analyst turns two rosters into "you win about N% of weeks". Code: `engine/src/matchup.ts` (the standard nine categories), `engine/src/anycat.ts` (any other category list, and points leagues), `engine/src/analyze.ts` and `engine/src/analyzeAny.ts` (inputs and output).

Three league formats are supported:

- **Head-to-head categories**: the standard nine, or any list of box-score categories (sections "The idea" to "Any category list").
- **Head-to-head points**: section "Points leagues".
- **Roto** (season-long rotisserie): no weekly matchup. See "Roto" at the end and `docs/roto-method.md`.

## The idea

In a head-to-head 9-category league you win a week by winning at least 5 of 9 categories. For each simulated week:

1. **Expected total** for each team and category = each lineup player's per-game average x the games his team plays that week. Game counts come from the NBA schedule in the nightly data file. They are known in advance, so they are **not** treated as luck. Without a schedule the engine assumes an average week (3.4 games) and says so.
2. **Add week-to-week luck**: how far a team's real weekly total lands from its expected total. This was measured, not assumed (below).
3. **Count the categories each side wins.** Fewer turnovers win TO. FG% and FT% are made / attempted.
4. Repeat 10,000 times with a fixed seed (same inputs, same answer). Report the share of weeks won overall and per category.

The opponent is either a real roster the user supplies, or a typical one: teams from simulated snake drafts of the league's size (each pick one of the best five remaining; positions ignored; each team plays its best N players).

## A week already under way

With `so_far` (stats banked by each side, plus the games each NBA team still plays) only the games left are expected-plus-luck; banked stats are fixed. Each player's remaining games are his own team's games left, so a side whose steal players have not played yet is credited with those steals still to come. The per-day game counts come from the public NBA scoreboard (`skills/matchup/scripts/games-left.mjs`; checked against the data file's weekly counts for all 30 teams). Luck was measured on whole weeks, so on a part of a week it is scaled by 1 / sqrt(share), where share is the lineup's games left over its games that week. FG% and FT% are re-weighted by attempts across banked and remaining. With nothing banked and the whole week left it reproduces the fresh-week result exactly. Without `games_left`, `remaining_share` gives every player the same share (rougher).

## Measured luck

Measured on 1,500 random 13-player rosters over the 25 full weeks of 2025-26, **after** removing the effect of how many games each player played:

| Category | Weekly swing, as % of the weekly total |
|---|---|
| PTS | 8% |
| REB | 9% |
| AST | 11% |
| STL | 17% |
| BLK | 23% |
| 3PM | 14% |
| TO | 13% |

FG% swings about 2.4 percentage points and FT% about 4.1. Luck is correlated across the counting categories at 0.1 to 0.3, except PTS and 3PM at 0.63 (threes are points). Luck shrinks with the square root of the number of players in the lineup: it was re-measured at 10 players and came out 1.15x, so the engine scales by sqrt(13 / lineup slots).

## Two-week matchup periods (NBA Cup and All-Star weeks)

Hosts merge two NBA weeks into one matchup when the NBA schedule is thin: the NBA Cup knockout week (2026-27: Mon 2026-11-30 to Sun 2026-12-13) and the All-Star week. The request gives the period with `matchup.period_end` (read from the host's matchup header), or the league card's `matchup_periods` as `league.matchup_periods`. The whole period is then the matchup: each player's games, the games left and the share left, the daily lineups and streaming, and the waiver and trade horizons (where the period is one entry, one matchup) all cover its 14 days. A league with no period given plays Monday-to-Sunday weeks, exactly as before.

Luck over the period is the one-week luck times 1 / sqrt(weeks in the period), **measured**: on the same 2025-26 game logs and method (1,500 random 13-player rosters), luck over 12 two-week periods was 0.69 to 0.74 of the one-week luck across categories and FG% / FT% (1 / sqrt(2) = 0.71). `engine/scripts/measure-period-luck.py` reproduces it:

| | PTS | REB | AST | STL | BLK | 3PM | TO | FG% | FT% |
|---|---|---|---|---|---|---|---|---|---|
| one week | 7.9% | 9.0% | 10.9% | 17.5% | 23.0% | 14.4% | 13.4% | 2.48 pts | 4.22 pts |
| two weeks | 5.8% | 6.5% | 8.0% | 12.0% | 16.1% | 10.2% | 9.5% | 1.72 pts | 2.94 pts |
| ratio | 0.73 | 0.72 | 0.74 | 0.69 | 0.70 | 0.71 | 0.71 | 0.69 | 0.70 |

NBA Cup knockout games whose teams are not known yet ("TBD" in the schedule) are counted for nobody: no player gets a game for them, so the teams that end up playing them are one game short each. The output says how many fall in the period, first.

## Any category list

Design: ADR 0001 (`docs/adr/0001-any-category-engine.md`). When a league does not use exactly the standard nine, `engine/src/anycat.ts` runs instead. The standard nine keep their own path and their numbers did not change (regression tests).

**Supported categories** are the ones a box score can give: MIN, FGM, FGA, FG%, FTM, FTA, FT%, 3PM, 3PA, 3P%, PTS, REB, OREB, DREB, AST, STL, BLK, TO, PF, A/T, DD (double-doubles) and TD (triple-doubles). Hosts name them in many ways ("Blocked Shots", "3PTM"); the engine maps the common names. Any other category stops the run, and the error names it.

**14 base stats.** Each player is described by 14 per-game numbers: minutes, made and attempted field goals, made and attempted free throws, made and attempted threes, offensive and defensive rebounds, assists, steals, blocks, turnovers and personal fouls. Each simulated week:

1. The expected weekly total of each base stat = per-game average x games, summed over the lineup (as in the nine-category path).
2. Luck is added to each base stat. Its size is a measured share of the weekly total, and the 14 luck draws are correlated with a measured correlation matrix (applied with a Cholesky factor). Both come from 2025-26 game logs: 1,500 random 13-player rosters over the 25 full weeks, after removing how many games each player played (`engine/scripts/measure-luck.py` generates `engine/src/lucktable.ts`). Luck is scaled by the lineup size and by the part of the week left, as in the nine-category path.
3. Double-doubles and triple-doubles are not given luck that way. They are drawn game by game: in each game a player has his own measured rate of a double-double (any two of PTS, REB, AST, STL, BLK at 10 or more) or triple-double, and each game is a yes-or-no draw at that rate.

**Derived categories are rebuilt from the base totals**, after luck. PTS = 2 x made field goals + made threes + made free throws. REB = offensive + defensive rebounds. FG%, FT% and 3P% = made / attempted. A/T = assists / turnovers. So a category can never disagree with its own parts: lucky made threes also raise PTS and 3P%.

**Lower is better** for TO and PF: the side with fewer wins the category.

**Ties.** A category where both sides are exactly equal is won by neither. The week is won with more categories won than the opponent; an equal count is a tie. The output reports win, tie and loss chances separately (`week_win_pct`, `week_tie_pct`, `week_loss_pct`), and a tie is never counted as a win. Ties matter most for DD and TD, where 0-0 is common.

**Team values and typical opponents** use the league's own category list: each player's ranking value is his score in the league's categories, and the simulated drafts pick by that value.

## Points leagues

A head-to-head points league is given as `league.scoring`: the host's stat names, each with its weight (negative for a penalty). The side with more fantasy points in the week wins; equal points are a tie. Code: `parseWeights` and `simulatePoints` in `engine/src/anycat.ts`.

- **Weights** apply to counting stats only. A weight on a percentage or ratio (FG%, A/T) is refused: weight the made and attempted counts instead.
- **Missed shots** are attempts minus makes. A weight on "field goals missed" (or free throws, or threes) becomes that weight on attempts and minus that weight on makes.
- **Rare events we do not track** (technical fouls, flagrant fouls, ejections, quadruple-doubles) are left out of the model. The output says so with a `NOT SCORED` notice in `assumptions`. Their effect is about 0.4% of a typical week's points. Checked against an ESPN league's scoring: 253 of 265 player games matched exactly, and the other 12 differed only by these untracked events.
- **Luck** comes from the same 14 base stats, their correlations and the game-by-game double- and triple-double draws. A week's points are the weighted sum of the simulated base totals, so points luck is derived, not a separate number. `engine/scripts/measure-points-luck.py` measures points luck directly from real weeks (the spread of actual week points around the expected points) for several scoring systems; it agrees with the derived model.
- **Output** gives week win, tie and loss chances and expected points for you and the opponent. There is no per-category result. Waiver and trade results give `expected_week_points_delta` (the change in expected week points) instead of category changes (issues #30, #31).

## Live score: exact, estimated or fresh-week

In a week already under way, the output says how the banked stats were read, in `live_score` (issue #22):

- **exact**: made and attempted counts were given (for example FGM and FGA). Nothing is estimated.
- **estimated**: the host shows only FG% and FT% (Yahoo does this). Banked attempts are estimated as each counted player's per-game attempts x his team's games already played, then turned into made shots with the shown percentage. The output says `LIVE SCORE ESTIMATED` and gives the size of the error.
- **fresh-week**: no usable live score. The whole week is simulated from 0-0, and the assumptions say so.

Measured error of the estimate (2025-26 ESPN box scores, about 1,300 random 10-player rosters per cut-off, cut-offs after Tuesday to Friday): banked field-goal attempts are overstated by about 16% (typical miss 15%) and free-throw attempts by about 28% (typical miss 24%), because rest days and short absences are not known. The effect on the week's final percentage is small: FG% typically under 0.1 points and FT% about 0.2 points (9 weeks in 10 within 0.4 and 1.0). Giving made and attempted counts makes it exact.

## Daily vs weekly: which number to quote

Full measurement: `docs/daily-vs-weekly.md` (issue #33).

- **Weekly number** (`week_win_pct`): each lineup player counts all his games for the week.
- **Daily number** (`daily.baseline_week_win_pct`): each day the best lineup among players whose team plays that day, so a bench player starts on days a starter is idle.

**In a daily-lineup league, quote the daily number** (owner decision, 2026-11-26). In a standard nine-category league it now fields both rosters day by day when the real opponent's roster is given. In the back-test this was slightly better than the weekly number (Brier 0.2256 vs 0.2289, inside one standard error; slope 0.70 vs 0.65). Both are still overconfident, mainly because injuries and rest are not known in advance.

Why the old daily number was wrong: it fielded only your side day by day and kept the opponent at a weekly total. Your bench starts added about +27.6 points of win chance to you; the opponent's bench, once counted, takes about the same back (-27.4). The old one-sided number was worse than a coin flip (a quoted 90-100% won 70%). It is kept only as `compare_with_weekly.you_only_daily_week_win_pct`, not for quoting. `compare_with_weekly` explains the gap between the two numbers.

Without the real opponent's roster, the typical opponents are fielded day by day too, each day their best players among those with a game (issue #90: before, they were weekly totals while your side was fielded day by day, which put you about 1.5 categories a week too high). Limits: weekly-lock leagues have no daily lineup, and the engine refuses. Lineups already set on the host can be passed as `daily.set_lineup` and `opponent_set_lineup`.

## What it does not model

The opponent's moves, future injuries, and (unless a scenario or the daily option is asked for) injuries and rest days during the week, lineup moves and streaming. Positions are used only when the league's slots are given. It is a probability for the rosters as they stand, not a prediction.

## Planned upgrade

One luck number per category ignores that some rosters swing more than others (across random rosters, 3PM luck ranged from 11.6% to 17.6% and BLK from 18% to 28%). The upgrade is per-player variance stored in the nightly data file, used when a prototype shows it moves a weekly win chance by more than a point or two.

## Scoring moves (waiver and trade)

A move is scored by re-running the same simulated weeks with the roster changed. The random draws are identical, so the difference in weekly win chance is the move's effect, not noise.

- **Waiver:** for each available player, try every drop and keep the one that helps most; rank moves by their total gain, averaged over the next two weeks of the schedule, so an add into an open spot ranks above a swap that gains less (issue #187; until 2026-12-18 moves were ranked by what the added player contributes beyond the drop). A candidate who would not enter the lineup (`bench-only`), or whose gain is only the drop (`no-gain-from-add`), is not ranked: dropping a player alone changes the week, and that effect would otherwise be credited to whoever is added. Candidates ranked below the number shown are listed as `below-top`, so none disappears. Each move reports the total change, the drop-only change and the add's own effect, and the data behind the add's estimate. The reported numbers for the top moves are re-scored at full length. When a week in the schedule still has games with a team to be announced (`TBD`), output carries `schedule_incomplete` and a warning: some teams' game counts may be low.
- **Trade:** remove the players given, add the players received, compare. With the other team's roster, the same for their side. Search tries every one-for-one swap and keeps those that help you without hurting them. Issue #120: `max_players` (2 or 3) adds packages built from the best few players of each side in that pass (and any named `give` / `get` player); a stated punt is the measure that chooses and ranks the offers.
- **Empty lineup spots** are filled by a replacement-level player (the last player a league of this size would draft).

Everything here is a difference between two simulations. Skills must not add advice that was not measured.

## Back-test: does a quoted 60% win 60% of the time?

Measured on 18 real weeks of 2025-26 (issue #9; full tables in `docs/calibration.md`, script `engine/scripts/calibration-backtest.ts`). Quotes with each team's real schedule game counts are **overconfident in the tails**: a quoted 90-100% won about 81%, 80-90% won 70%, 70-80% won 61%; quotes of 40-60% are fine (calibration slope 0.61; Brier 0.235 against 0.250 for a coin flip). With the games players really played, the same model is nearly calibrated (slope 0.94), so the luck table is about right and the gap comes from injuries and rest, which the model does not include. Custom category lists and points leagues behave the same. Until that is addressed, treat quotes above about 80% or below about 20% as less certain than they look.

## Lineup slots and positions

With `league.slots` the lineup is filled by position instead of "best N". Players are taken best-first and kept if everyone kept can still be seated (the best lineup for any such slot set, because seating is a matching problem where best-first is optimal). A player whose team has no game that week is not available. Players with no positions fill UTIL only; the engine warns and turns the empty-slot check off rather than guess. Typical (simulated-draft) opponents stay position-free, so team-check numbers do not move; your team and a real opponent use real slots. In move ranking, a move that leaves a required slot with nobody eligible is listed as `breaks-slot` and never recommended. A lineup the user gives is used as given; the best fit is shown next to it with its win chance.

## Add limit and injured list

A roster player whose host status is one the league lets into an IL slot moves there while slots are open, freeing his spot; an add needs no drop while a roster spot is open (a move with a null drop is scored against the roster as it stands). With `adds_left`, the best group of moves is found greedily (apply the best, re-rank against the changed roster, repeat) and the combined roster is re-simulated, so the number is a measured difference, not a sum.

## Injury windows and scenarios

A player is out from a day until a return day (or for the whole horizon). Games on those days are lost, using the day-by-day schedule (spread evenly over the week and flagged when only weekly counts exist). After a return the first 3 games count at 80% of normal output: an assumption, not measured, user-adjustable; the real figure can be measured if game logs are added. A host OUT tag with no date means out for the rest of this week and back next week (flagged); in a matchup period longer than a week (NBA Cup, All-Star) it means out for the rest of the matchup, back the day after the period ends, and the flag names that day (issue #56: "counted out for this matchup (through Dec 13)"). Matchup, daily lineups, streaming and waivers use this; trades and the outlook keep the #52 rule and score both readings. With `so_far.games_left`, an injured player's games left are his team's last games as he plays them, so the count matches the host's "Remaining". GTD/DTD counts as playing. Statuses are read live each run and never stored.

## Daily lineups and streaming

With a daily lock the days left are modelled one by one: each day the best lineup among players whose teams play that day. Start and bench changes, and adding a streamer for the rest of the week, are differences between two simulations. Luck was measured on whole weeks and is scaled by 1 / sqrt(share left) for the part left; under a third of the lineup's games left the output is labelled rougher.

## Rest of season and playoffs

Each remaining week's win and tie chance comes from the weekly simulation (real opponent roster when given, typical otherwise). The season is then played out thousands of times: your results from those chances; other teams' remaining games as fair coin flips (their rosters are unknown); seeds by record with ties settled by the tiebreaker only as far as today's values are known, else a coin flip; a bracket padded to a power of two with byes for the top seeds; each round's win chance from the weekly simulation against a typical opponent. Output states these limits, and `tiebreak_decides_pct` says how often a tie settled your spot.

## Roto

Roto (season-long rotisserie) has no weekly winner, so there is no weekly matchup, outlook, add limit or daily lineup. Each team is ranked in every category on season totals, and the engine projects the rest of the season: expected final roto points, the chance of each finishing place, and for a waiver add or a trade the change in those. Method, measured luck, back-test and limits: `docs/roto-method.md` and ADR 0003.
