# Trades over the rest of the season (issue #39)

Owner decision 2026-12-03. Before #39 a trade was scored over the next `horizon_weeks` (default 2, at most 4). Short horizons flipped verdicts in both live tests: a player with a heavy fortnight looked better than he is for the season.

**Now.** The headline numbers of a trade (evaluate and search) are the average week win chance over every week left in the day-by-day NBA schedule (to mid-April), each week with its real games; in a daily-lock league each week is scored with the daily model (#40). The near-term number, the old headline, sits beside it as `next_weeks` (same `horizon_weeks`, identical to the old output). `trade.horizon: "weeks"` keeps the old behaviour; without a day-by-day schedule a trade falls back to it and says so. Waivers keep the near-term horizon (a pickup is for now).

**Cost.** The simulation budget of the near-term horizon is spread over the season weeks (6000 x 2 over 19 weeks = 632 simulated weeks per week, at least 300), and so is the search's screening pass (2000 x 2 over 19 = 211 per week). One seed for all, so the difference between two rosters stays steady: across seeds 1-3 the season delta moved about ±0.6 points, the same as the 2-week one. Search re-scores twice as many finalists as asked for at full length and lists only those that still help you without lowering the other team, best for you first by those numbers (before, offers were listed in screening order and not re-checked).

Speed-ups that change no number (pinned tests byte-identical; the table below identical before and after): the custom-category and points simulation uses precompiled category formulas and no per-week allocation; the simulated drafts behind the typical opponents are drafted once and reused for every week; each opponent roster is sorted once and its daily lineups summed in the same order without allocation; double- and triple-double chances are not built for opponents in a league that scores neither.

| Median runtime (6000 sims, 6 rosters) | Next 2 weeks, before #39 | Rest of season, first build | Rest of season, now | Next 2 weeks, now |
|---|---|---|---|---|
| Trade evaluation | 0.36 s | 1.4 s | 0.60 s (includes `next_weeks`) | 0.16 s |
| One-for-one search | 5.2 s | 17.7 s | 2.8 s | 2.1 s |

**Before/after** (snapshot 2026-12-03, 19 season weeks; the 6 rosters of `daily-vs-weekly.md`, daily lock). Change in your week win chance, points:

| Roster | Trade | Next 2 weeks | Rest of season |
|---|---|---|---|
| LOP #11 | Zion + DiVincenzo for Embiid | 4.8 | 9.9 |
| LOP #11 | Flagg for Acuff | -6.8 | -8.9 |
| LOP #11 | Beal for Garland + Castle | 4.3 | 5.0 |
| LOP #11 | Beal + Carrington for Garland + Castle | -1.0 | 1.8 |
| LOP #22 | Jaren Jackson Jr. + Murray for Mitchell | -1.6 | 2.8 |
| LOP #22 | Adebayo for George | -6.2 | -4.3 |
| LOP #22 | Edgecombe for Green + V. Williams | -0.6 | -4.2 |
| LOP #22 | Edgecombe + Mara for Green + V. Williams | -0.6 | -4.2 |
| Survivors #11 | Adebayo + Nurkic for LeBron | -3.9 | 1.6 |
| Survivors #11 | Irving for Randle | 0.3 | -7.3 |
| Survivors #11 | Allen for Butler + Collins | 4.1 | 4.0 |
| Survivors #11 | Allen + Oubre for Butler + Collins | -3.5 | 1.1 |
| Survivors #22 | Murray + Barrett for Sabonis | -1.3 | 0.3 |
| Survivors #22 | Edwards for Randle | -4.3 | -4.9 |
| Survivors #22 | Holmgren for Lendeborg + Capela | -5.0 | -3.2 |
| Survivors #22 | Holmgren + Strus for Lendeborg + Capela | -10.2 | -6.6 |
| ESPN #11 | Adebayo + Nurkic for LeBron | -3.4 | 2.2 |
| ESPN #11 | Irving for Randle | 3.7 | -5.0 |
| ESPN #11 | Allen for Butler + Collins | 3.6 | 2.8 |
| ESPN #11 | Allen + Oubre for Butler + Collins | -5.1 | 0.7 |
| ESPN #22 | Murray + Barrett for Sabonis | -3.0 | -3.4 |
| ESPN #22 | Edwards for Randle | -4.7 | -4.6 |
| ESPN #22 | Holmgren for Lendeborg + Capela | -5.1 | -2.8 |
| ESPN #22 | Holmgren + Strus for Lendeborg + Capela | -10.5 | -5.3 |

Your side: 9 of 24 change sign, 15 move by more than 2 points; the other team's side: 10 of 24 change sign.
