# Daily vs weekly week-win chance (issue #33)

> Since issue #87 the weekly model of a daily-lock league also fields each day of the period on its own (`fieldDay` in `engine/src/lineup.ts`), so in those leagues the two numbers now match and `compare_with_weekly.from_bench` is 0. The measurements below compare the earlier fixed weekly lineup with daily fielding.

Measured on 2025-26 data and the live schedule. Nothing in the engine was tuned. Scripts: `engine/scripts/daily-vs-weekly.ts` (decomposition on the live snapshot), `engine/scripts/daily-backtest.ts` (calibration, same data export and pool/pair method as `calibration-backtest.ts`). The daily output now carries `compare_with_weekly` (additive; no existing number changed).

## Why the two numbers differ

The weekly model counts each of your best 10 players' games all week. The daily model fields the best 10 every day among players whose team plays, so a bench player starts on days when a starter is idle (about +9 games per side per week, 13 players and 10 slots). **But the headline daily number gives that to your side only: the opponent stays at his weekly total.** So it is biased toward you.

100 random 13-player rosters vs 13-player rosters (150 best players of the live snapshot), week of 2026-11-23, 10 starters:

| Source | Win-chance points |
|---|---|
| Weekly number (reference) | 48.4% mean |
| Your bench starts on idle days (+9.0 games), opponent kept weekly = the headline daily number | +27.6 |
| Opponent's bench also starts on idle days (+9.1 games) | -27.4 |
| Net, both sides fielded day by day, vs weekly | +0.1 (mean abs per pair 7.2) |
| Games counted differently (weekly schedule vs day schedule) | 0 (118 team-weeks checked, identical) |
| Positions and slots (guessed from stat lines) vs 10 bare starters | about 0: bench games +9.0 vs +9.1; net gap 0.0 |

The 63% vs 88% case in the issue is this: about +25 from your bench alone. With both sides fielded day by day the average gap vanishes; individual pairs still differ by about 7 points because the idle days of your starters and theirs differ (real signal about who has the better-timed bench).

## Calibration (2025-26, 18 weeks, 5,271 matchups, week-clustered SE)

Quotes use pre-week information and the real day-by-day team schedule. Outcome R_daily: each day each side starts its 10 best (by pre-week value) among players who really played that day; R_all: every player counts for every game played (as in `calibration.md`). Quote coin flip Brier is 0.2500; slope 1 is calibrated.

| Quote | Mean quote | Brier vs R_daily | Slope vs R_daily | Brier vs R_all | Slope vs R_all |
|---|---|---|---|---|---|
| Weekly | 49.7% | 0.2289 ±0.006 | 0.65 ±0.04 | 0.2294 | 0.65 |
| Daily, your side only (the current headline) | 77.1% | 0.3012 ±0.009 | 0.28 ±0.04 | 0.3006 | 0.28 |
| Daily, both sides day by day | 49.8% | 0.2256 ±0.005 | 0.70 ±0.04 | 0.2264 | 0.69 |

The base rate of "you win" is 50.0%. The headline daily number is worse than a coin flip (a quoted 90-100% won 70%). Fielding both sides day by day is slightly better than the weekly number (Brier 0.2256 vs 0.2289, inside one standard error of each other; slope 0.70 vs 0.65) and is still overconfident, like the weekly one, mainly because injuries and rest are not known in advance.

Caveat: the realised daily lineup uses hindsight on who played each day (real managers see most inactives before lock); rosters are random draws from the 182 best players with 13 players and 10 slots, no positions.

## Decision and fix (owner, 2026-11-26)
Use the daily model for daily-lineup leagues. The headline `daily.baseline_week_win_pct` now fields both rosters day by day when a real opponent is given (the old one-sided number is kept as `compare_with_weekly.you_only_daily_week_win_pct`, not for quoting). The lineup already set on My Team can be passed as `daily.set_lineup` / `opponent_set_lineup`. Back-test row "Daily, both sides day by day" above is the number now quoted.

## Trades and waivers in daily-lock leagues (issue #40, owner decision 2026-12-03)

Before #40 trades and waivers always used the weekly model: the best `lineup_slots` players' games all week, everyone else sitting. In a daily-lock league that gave a bench player zero value, so a bench sweetener showed nothing.

Now, when `league.lineup_lock` is `"daily"`, trade evaluation, trade search, waiver moves and `best_use_of_adds` use the daily model. **There is no fixed starter/bench line: each day the players placed in the counted slots (the league's starter count, positions respected when `league.slots` and positions are given) count, and nobody else does that day.** Typical opponents are fielded the same way, so the number is not tilted toward you (the lesson above). Weekly-lock leagues, and requests without `lineup_lock`, are unchanged (pinned in `engine/test/daily-moves.test.ts`; byte-identical on the realistic cases below). Without a day-by-day schedule for the weeks used, a daily league falls back to the weekly model and says so.

**Roster-size rule.** Once every rostered player can count, roster size matters. Without a rule an uneven trade looked absurd: the side receiving a 2-for-1 fielded 14 players on idle days, the other left its open spot empty. In daily mode a side over the league's `roster_spots` drops its lowest-valued player(s), and open roster spots are filled with replacement-level players (the same filler the weekly model uses for an empty lineup spot), as could be added from waivers.

**Runtime.** The day-by-day bookkeeping costs about 30%. Waivers take longer mainly because almost no candidate is skipped as bench-only any more, so all are simulated: median 13.5 s weekly vs 36 s daily for 30 candidates. Trade evaluation 0.29 s vs 0.36 s; one-for-one search 5.6 s vs 5.0 s.

**Before/after** (snapshot 2026-12-03, weeks of 2026-11-30 and 12-07, 6000 simulated weeks; 6 rosters from simulated snake drafts, positions guessed from stat lines; LOP 14x13 Yahoo custom 11-cat with slots, Survivors 10x13 Yahoo nine-cat with slots, ESPN-style 10x13 points with 10 starters and ESPN default scoring assumed). Points of your week win chance:

| Roster | Case | Weekly | Daily |
|---|---|---|---|
| LOP #11 | 2-for-1 Zion + DiVincenzo for Embiid | -1.2 | +4.8 |
| LOP #11 | bench player thrown in (Castle) | 0 | +1.5 |
| LOP #11 | 2-for-2 with bench players | +6.4 | -1.0 |
| LOP #11 | top waiver: Ware for McCain | 15.1 | 12.2 |
| LOP #22 | 2-for-1 Jaren Jackson Jr. + Murray for Mitchell | -3.3 | -1.6 |
| LOP #22 | bench player thrown in (Vince Williams Jr.) | 0 | -0.7 |
| LOP #22 | 2-for-2 with bench players | -7.0 | -0.6 |
| LOP #22 | top waiver: Ware for Mara | 9.2 | 7.2 |
| Survivors #11 | 2-for-1 Adebayo + Nurkic for LeBron | -3.6 | -3.9 |
| Survivors #11 | bench player thrown in (Collins) | 1.7 | 3.7 |
| Survivors #11 | 2-for-2 with bench players | -3.8 | -3.5 |
| Survivors #11 | top waiver (C. Johnson / Naz Reid) | 0.5 | 5.3 |
| Survivors #22 | 2-for-1 Murray + Barrett for Sabonis | -5.6 | -1.3 |
| Survivors #22 | bench player thrown in (Capela) | 0 | +3.1 |
| Survivors #22 | 2-for-2 with bench players | -6.9 | -10.2 |
| Survivors #22 | top waiver: Zubac for Jones | 8.0 | 7.8 |
| ESPN #11 | 2-for-1 Adebayo + Nurkic for LeBron | -5.4 | -3.4 |
| ESPN #11 | bench player thrown in (Collins) | 0 | +4.7 |
| ESPN #11 | 2-for-2 with bench players | -2.0 | -5.1 |
| ESPN #11 | top waiver: Zubac | 4.9 | 9.1 |
| ESPN #22 | 2-for-1 Murray + Barrett for Sabonis | -6.1 | -3.0 |
| ESPN #22 | bench player thrown in (Capela) | 0 | +2.8 |
| ESPN #22 | 2-for-2 with bench players | -6.4 | -10.5 |
| ESPN #22 | top waiver: Zubac for Jones | 8.7 | 10.2 |

Over 36 measured numbers (these plus the partner side of each 2-for-1 and the whole 1-for-2 package), 12 change sign and 24 move by more than 2 points. A bench player thrown into a trade was worth 0 in 5 of 6 weekly cases and is worth -0.7 to +4.7 daily (negative when his games fall on days your starters already fill and he displaces a bench player who played on idle days). Candidates left out as bench-only dropped from 8-22 of 30 to 0.

## The daily number checked against the weekly one (issue #46, 2026-12-04)

Reported on one live two-week matchup (NBA Cup period, 2026-11-30 to 12-13, same rosters and live score): the daily number was below the weekly one, a one-game swap moved it +16 against +6 weekly, and a re-run one day later moved it 24% to 32%. Reproduced exactly on an anonymised copy (`engine/test/fixtures/issue46-live.json`, test `engine/test/daily-consistency.test.ts`).

**The check.** `compare_with_weekly.weekly_lineups_week_win_pct` runs the daily simulation with each side held to the weekly model's lineup (no bench starts). It must give the weekly number; then the whole gap is the bench games, split in `gap_points` (`your_bench`, then `opponent_bench`). `consistent` is false (and a warning is added) when the two are more than 3 points apart.

**Root cause: games already in the live score were counted again.** With a live score, the weekly model uses each team's `so_far.games_left`; the daily model modelled every scheduled game from `as_of`. When `as_of`'s early games were already in the live score, they were counted twice. Now a team's games in the days modelled are its last `games_left` (`daily.inputs.games_left.source`: `so_far.games_left`). Nothing changes without a live score's `games_left`, nor when it matches the schedule.

**The rest is real.** Below the weekly number, and +16 for a swap, are what fielding both sides day by day gives in this period: few games are left, so nearly every rostered player counts, and the opponent's bench adds more than yours. The category changes now come with every streaming move and plan step (`categories_delta_points`).

The issue's case (as of Dec 4; Dec 3 = the run a day earlier, same live score):

| Roster | Weekly | Daily before | Daily after | Held to weekly lineups | Your bench | Opponent bench |
|---|---|---|---|---|---|---|
| No move | 39% | 32% | 32% | 38% (-1.3) | +21.2 (+7 games) | -26.6 (+8 games) |
| Swap a streamer in (a center) | 45% | 48% | 48% | 44% | +33.1 | -29.0 |
| Swap in a guard | 42% | 45% | 45% | 41% | +28.0 | -23.9 |
| No move, as of Dec 3 | 32% | **24%** | **28%** | 30% (before the fix: 26%, inconsistent) | +24.0 | -25.9 |

The -1.3 held to the weekly lineups is one player out with no return date: the weekly model spreads his missed games evenly over the period, the daily model puts them on the days. The streamer swap gains in AST (+14 points), 3PM (+7), PTS (+6) and BLK (+5): the player it replaces counted on most days. From Dec 3 to Dec 4 one game per side left `games_left` (a POR and a UTA game) while the live score was not updated: the weekly number moved 32% to 39% and the daily one 28% to 32%. `daily.inputs` now echoes `as_of`, the games left per side and the live score, so a re-run can say what changed.

**Back-test, `engine/scripts/daily-vs-weekly.ts` (60 random pairs from the 150 best players, week of 2026-11-30, 1,500 simulated weeks).** Before the start of the week the fix changes nothing and the check holds exactly. With a live score (`--live`: as of Thursday, Monday-Thursday banked, games left from Friday, so Thursday's games are in the live score):

| Week of 2026-11-30, 10 starters / positions + slots | Inconsistent pairs | Mean abs (held - weekly) | Mean daily (both) | Mean abs gap daily - weekly |
|---|---|---|---|---|
| Fresh week | 0 / 0 of 60 | 0.0 / 0.0 | 51.3% / 52.1% (weekly 51.4% / 52.6%) | 6.5 / 7.4 |
| Live score, before the fix | 36 / 35 of 60 | 10.0 / 10.2 (largest 44 / 48) | 51.0% / 51.0% (weekly 49.2% / 49.3%) | 12.9 / 13.3 |
| Live score, after the fix | 0 / 0 of 60 | 0.0 / 0.0 | 49.6% / 49.6% | 5.5 / 5.5 |

Before the fix Thursday's games were counted twice (each side's games left 9.2 instead of 7.3), the bench's share grew with them (+3.2 instead of +2.3 games), and the daily number was off the weekly one by 13 points on average for reasons other than the bench. The calibration table above (`engine/scripts/daily-backtest.ts`) quotes fresh weeks before they start: re-run, unchanged. The streaming plan back-test (`docs/streaming-plan.md`) also starts each week fresh, so it is unchanged.
