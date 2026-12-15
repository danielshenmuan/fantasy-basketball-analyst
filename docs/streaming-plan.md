# Multi-day streaming plan (issue #44)

`matchup.daily.stream` used to rank single adds, each kept to the end of the week. `daily.stream_plan` now plans the streaming spot day by day within the adds left: "add A Monday, swap to B Wednesday, swap to C Friday".

## Method (owner decision, option A)

Step by step. Step one is the best single add on the first add day (`streaming.moves[0]`, the existing scoring). Then, while adds are left, every later day and every free-agent candidate not yet used is tried as a swap for the streamer the plan added; the best swap (on the quick 2,500 simulated weeks) is re-scored at full size and kept only if it raises the week win chance with daily lineups. A step that does not ends the plan. All steps use the same fixed-seed simulated weeks, so they compare fairly.

- Step one may drop any rostered player (or use an open spot), as before. Later steps drop only the plan's own streamer, never a core player mid-week. A player the plan dropped is not added back (he goes to waivers).
- `league.adds_effective` (league card) or `daily.stream.adds_effective`: `"same_day"` (default; Yahoo and ESPN free agents) or `"next_day"`: the added player plays from the day after the move and the player dropped keeps the day of the move. It applies to `streaming.moves` too. Candidates must be free agents.
- Never more steps than `adds_left`.
- Output: dated steps (date of the move, add, drop, days he plays while he holds the spot, week win chance after the step and its change), the three week win chances (no moves, best single add, the plan), adds used, and a timeline of every day of the matchup period (who holds the spot, counted or not, each add on its day). Two-week periods give 14 days.

Nothing else changed: every existing output is byte-identical (26 requests: all docs/cards samples plus four daily streaming variants). The daily streaming card changes by design: with a one-step plan it is the old card plus the new `chances` and `timeline`; with more steps the headline and the move list are the plan's.

## Games added, the add limit, two spots, provisional steps (issues #160, #161, #162)

**Games added (#160).** `stream_plan.games`: counted games (players placed in a lineup slot) over the days left, with no moves and with the plan, per day and in total (`by_day`, `no_moves`, `plan`, `added`). The card shows the strip and the totals.

**Using the adds.** The steps above stop at the first step that does not raise the week win chance (expected categories won in each-category leagues). When adds are left (`adds_left` given), the plan goes on for counted games: each further step is the swap that adds the most counted games, kept only while the plan stays within `VOLUME_TOLERANCE` of the best it reached (0.05 expected categories, 1 point of week win chance), never below no moves, and with the season check. Such a step is marked `for_games` and may show a negative change; its `categories_delta_points` is the trade-off. The tolerance is a policy choice, not a measurement. When adds are still left, `unused_adds` says why in one line: no free agent plays more open-slot days than the streamer already does, no free agent has a later game, or "Another add would add N counted games but lower expected categories won by 0.12" (the measured cost). Without `adds_left` there is no limit to fill and no step is made for games.

**One spot or two (#161).** With two or more adds left, `stream_plan.spots` lists three options, each with counted games, games added and the result: no moves, one streaming spot (the plan above) and two. In the two-spot option the first spot may use half the adds (rounded up; the plan above when it already fits), the second spot gets the rest: its first add is the best (free agent, roster player to drop) pair on top of the first spot's plan, under the same drop rules and season check, never dropping the first spot's drop or a streamer, then the same step-by-step plan for that spot. `moves[].spot` says which spot each move belongs to. The main plan (`steps`) stays the one-spot plan.

**Provisional steps and backups (#162).** A plan names players for later days that another team may take. Only a move made today is firm; every step dated after today is `provisional` and carries up to `BACKUPS` = 3 `backups`: free agents, not already in the plan, who have a game on the day the step takes the spot, best plan first. Each has his days, the step's change with him in place of the planned streamer (`delta_points`, `categories_delta_points` / `categories_delta`: his main categories), and `vs_plan_points` (`vs_plan_categories`): what he costs or gains against the planned player. If the host gives them, `candidates[].pct_rostered` and `pct_change` are echoed as `ownership` on backups and steps; nothing is estimated. Running the request again on a later day re-plans from the free-agent list, the adds left and the day given (`as_of`), and its first move is firm. `provisional_note` says so.

## Move timing (issue #57)

Before, every first move was made on the first add day, so the player dropped lost his games before the added player's first game for nothing. Now each move is dated and scored on the latest day that loses nothing:

- The added player takes the spot on his **first counted game** (the first of his games where the best lineup places him). The player dropped keeps every game before that day. Same-day adds: the move is made by that day; next-day adds: by the day before.
- `timing` on every `streaming.moves[]` and `stream_plan.steps[]`: `by` (the latest day), `after` (the dropped player's last game before then: make the move after it), `today` (the best day is today), `games_kept` (his games that waiting keeps) and `text` ("Make the move today.", "No rush: make the move after tonight's games, by Mon Dec 7. Waiting keeps 1 game.", "No rush: make the move any day by Mon Dec 7."). Moves with games kept also carry `if_today`: the same move made today and its change against the best timing.
- The plan uses the same rule for every step: a streamer takes the spot on one of his game days, and the one before him keeps his games until then. Because step one may now start later, the plan can also put a streamer in **before** its first add, in the dropped player's days, when that beats keeping him; later steps still swap only the plan's own streamers. Each step's week win chance is the plan up to and including it, in date order.
- The day strip leaves days before today blank, unless the host's transaction date is given (`daily.stream.acquired: [{name, date}]`): then the dropped player holds the spot from the day he joined.
- The pickup can be taken by another team while waiting. That risk is the user's to judge; the card says when the move can wait. Later steps carry the same risk, handled by provisional steps and backups (issue #162, below).

Measured with the back-test below (same 180 requests, same-day adds, before → after the timing rule): single best add over no moves +7.7 → +8.2 points of week win chance on average (median +7.1 → +7.7); plan over no moves +11.0 → +11.7 (median +10.4 → +11.1); plan over the single best add +3.3 → +3.6; adds used 2.43 → 2.58. These requests start on Monday, when few dropped players have a game before the add's first; mid-week, with a live roster, the timing matters more (in the #57 report the move threw away a game the same night).

## Drop candidates (issue #58)

A streaming move is scored on this matchup only, so on its own it would drop anyone, a star included. Now:

- **The rule.** A roster player may be dropped for a streamer only when his rest-of-season value (the engine's ranking value on the rest-of-season basis, internal and never shown) is at most the streamer's plus `DROP_MARGIN` = 1.5. Players left out for every candidate are listed in `streaming.never_dropped`.
- **The season check** (Daniel's choice, 2026-12-04, option B). A drop the rule allows is still left out when what it costs over the whole rest of the season is more than the move gains this matchup: cost a week (`drop_cost`, below) times the weeks left after the matchup (the day-by-day schedule's weeks from the Monday after `period_end`), against the move's gain (points of week win chance, or expected categories in each-category leagues). The best option per streamer is checked first; when it fails, that streamer's next best drop is tried. Drops left out this way are listed in `streaming.season_cost_blocked`. Off with `daily.stream.droppable` (the user's own list) and when the schedule has no weeks after the matchup. Example (sample roster, Dec 21, about 13 weeks left): Michael Porter Jr. for Podziemski gains 1.9 points this week and costs 4.5 a week after it, about 58 over the season: left out. Malik Monk for Podziemski gains 13.1 and gains 2.3 a week after: kept.
- **The user's say.** `daily.stream.keep`: players never dropped. `daily.stream.droppable`: when given, the only players who may be dropped (the rule then does not apply).
- **The injured list.** With the league's `il_slots` and `il_eligible_statuses`, a player out for the rest of the matchup with an eligible status moves to an open IL slot instead (`il` on the move, `drop` null, card: "move X to IL"). When the best drop is such a player and the IL is full: `streaming.il_full`, "IL full (4 of 4): move one back or drop a bench player."
- **No drop is worth it.** When a streamer would help only by dropping a player who may not be dropped, there is no move and `streaming.no_drop` is set; the card says "No drop is worth it."
- **What the drop costs.** Each move with a drop carries `drop_cost`: what losing that player costs every week for the rest of the season, the streamer kept in his place, against typical opponents on rest-of-season form over the weeks after this matchup: `week_win_points` (one-win and points leagues) or `delta_categories` (each-category leagues), and `text` ("costs 0.4 categories a week for the rest of the season"; under 0.05 categories or 0.5 points: "costs nothing measurable for the rest of the season"). The card shows it under the move and each alternative.

The margin, measured (`engine/scripts/drop-margin-measure.ts`, 2026-12-04 snapshot): four drafted 12-team leagues of 13-player rosters, three rosters each, every roster player against every fourth of the next 40 free agents, 1,560 pairs; the cost of the drop a week for the rest of the season by the value gap (roster player minus streamer):

| Value gap | Pairs | Week win points, median (p25 / p75) | Categories a week, median (p25 / p75) |
|---|---|---|---|
| 0 to 0.5 | 65 | 2.0 (-0.6 / 3.7) | 0.06 (-0.02 / 0.14) |
| 0.5 to 1 | 150 | 1.9 (0.4 / 4.2) | 0.07 (0.01 / 0.14) |
| 1 to 1.5 | 179 | 2.4 (0.5 / 4.2) | 0.08 (0.02 / 0.14) |
| 1.5 to 2 | 178 | 2.8 (0.9 / 4.7) | 0.10 (0.04 / 0.16) |
| 2 to 2.5 | 180 | 3.1 (1.2 / 5.0) | 0.11 (0.04 / 0.16) |
| 2.5 to 3 | 151 | 4.0 (1.9 / 6.1) | 0.14 (0.07 / 0.22) |
| 3 to 4 | 215 | 4.9 (3.5 / 6.5) | 0.17 (0.12 / 0.23) |
| 4 to 5 | 156 | 6.4 (4.1 / 8.1) | 0.22 (0.14 / 0.26) |
| 5 to 7 | 161 | 7.7 (5.3 / 10.4) | 0.27 (0.19 / 0.35) |
| over 7 | 125 | 12.0 (9.1 / 14.9) | 0.41 (0.32 / 0.55) |

Up to a gap of 1.5 the cost stays at the level of near-equal pairs (noise and roster fit); above it, it climbs with the gap, and from 2.5 even the 25th percentile is clearly a cost. 1.5 keeps every drop that is a wash for the season and leaves out the ones that are not; `drop_cost` then shows what each allowed drop still costs.

## Measurement (2025-26, 18 weeks, 180 requests)

Script: `engine/scripts/stream-plan-backtest.ts` (the real engine on a snapshot built per week from the calibration back-test's game export). Weeks: every full week from the sixth (18 weeks, 2025-11-24 to 2026-04-06). Each week, players with 15+ games before it, averaged over those games. A 10-team, 13-player league drafted snake-style by pre-week value (each pick among the best 3 left). **No real free-agent lists exist for 2025-26, so the pool is built by rule: everyone outside the 130 rostered players, ranked by the same pre-week value; the candidates are the best 15 of them whose team plays that week.** Each team plays the next (1-2, 3-4, ...), both sides get a request: as of Monday, 10 lineup slots, standard nine, both rosters fielded day by day, 4 adds left, same-day adds, 10,000 simulated weeks. The schedule is the days teams really played.

Points of week win chance with daily lineups:

| | Mean | p10 | p25 | Median | p75 | p90 | Max |
|---|---|---|---|---|---|---|---|
| Plan over the single best add | +3.3 | 0 | +1.8 | +3.5 | +4.7 | +5.9 | +11.6 |
| Plan over no moves | +11.0 | +6.0 | +8.0 | +10.4 | +13.9 | +16.8 | +29.5 |
| (Single best add over no moves) | +7.7 | +3.6 | +4.9 | +7.1 | +10.0 | +12.8 | +19.3 |

Plan over the single best add, by size: 23 requests 0 (the plan stopped after the first add), 13 under 1 point, 34 from 1 to 3, 75 from 3 to 5, 28 from 5 to 8, 7 over 8. Never below 0.

- **How often the plan beats the single best add:** 87.2% of requests (80.0% by a point or more).
- **Adds used:** 2.43 on average of 4 (1 add: 23 requests, 2: 84, 3: 46, 4: 27). Every request had a helpful first add.
- **Runtime per request:** median 1.34 s (p90 1.61 s, max 1.89 s) for the whole matchup request with 15 candidates. With 30 candidates (the sample requests) the single-add ranking alone takes about 1.5 s and the plan adds 1 to 2 s (2.5 s for three adds in a week, 3.6 s for four adds in a two-week period).

**Next-day adds** (same requests, `adds_effective: "next_day"`, for information): plan over the single best add +3.1 on average (median +3.5, p90 +5.9, max +12.4); plan over no moves +9.3 (single best add over no moves +6.2); the plan beats the single best add in 82.2% of requests (75.0% by a point or more); 2.36 adds used on average (1: 32, 2: 67, 3: 66, 4: 15); median 1.34 s per request.

## Option B (information only, not shipped)

Keeping the best 3 partial plans at each step instead of 1, on the same 180 requests: B beats A in 67 (37%), by +1.7 points on average when it does (max +7.2; 33 requests by a point or more); equal in 111; worse in 2 (by at most 2.0: B ranks branches on the quick simulation). Mean over all requests +0.6 points. B uses 2.69 adds on average and takes a median 1.55 s per request (p90 2.17 s).

## Caveats

Pre-week averages and the real schedule only: no injuries or rest known in advance, and the plan's numbers are the engine's quotes, not realised results. The free-agent pool is the rule above, not a real league's wire. 13-player rosters with 10 slots and no positions, as in the other back-tests.
