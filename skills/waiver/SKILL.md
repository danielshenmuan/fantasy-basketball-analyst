---
name: waiver
description: Fantasy basketball waiver-wire and streaming help for head-to-head category leagues (the standard nine or any custom list), head-to-head points leagues and rotisserie (roto) leagues. Use when the user asks who to pick up, who to drop, whether a free agent is worth adding, or how to stream a roster spot. Reads the user's roster and the list of available players, then ranks each add (with the best drop) by how much it changes the user's weekly win chance (in roto, their expected roto points and finish), counting each player's real games from the NBA schedule.
---

# Fantasy basketball: pickups and drops

Ranks available players by what adding each one does to the user's chance of winning a week. A script does all the math. Every number is a difference between two simulations of the same weeks, one with the move and one without. **Never recommend a move from your own judgment: only report what the script measured.**

**Head-to-head category leagues with any mix of these categories** (PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO, plus FGM, FGA, FTM, FTA, 3PA, 3P%, OREB, DREB, PF, A/T, MIN, DD (double-doubles) and TD (triple-doubles)) are supported. Put the league's categories, exactly as the host names them, in `league.categories` of the request (for example `["Points","Rebounds","3-pointers made","Double-doubles"]`). Leave it out only for the standard nine. If a category is not on the list, the script stops and names it: say so plainly and do not approximate. A tie in the week is reported as a tie, not a win. Roto leagues use `league.format: "roto"` (see the Roto section below); points leagues use `league.scoring` (see below).

This skill is read-only. Never ask for a password, and never make adds, drops or trades for the user.

## What you need

1. **League settings**: teams, starters (players who count each week) and active roster spots. Use the user's **league card** (a pasted "FANTASY LEAGUE CARD" or `~/.fantasy-analyst/league.json`) if there is one; otherwise suggest the `setup` skill and ask directly meanwhile. Also note the **weekly add limit** and how many adds are left this week.
2. **The user's roster**, IL players marked.
3. **The available players**: the best ones in the league's free-agent list. Send **at most 60**. Take them from the top of the list by percent rostered or recent production. Mention any player the user is specifically thinking of adding, even if he is not at the top.

Read all three in one pass without asking for pasted text: follow `../analyst/reading-a-league.md` (Yahoo players page filtered to Available; ESPN `view=kona_player_info` with the free-agent filter). Then, by the first route that works, in this order: a connected league tool; Claude in Chrome in the user's own signed-in browser; the built-in browser or computer use (the user signs in themselves if needed); text the user pastes; screenshots; the user typing names. If a route fails, say why in a few words and try the next.

**Before running anything, show the roster, the league settings and the candidate list, and ask the user to confirm.**

## Add limit, open spots and the injured list

- Send `waiver.adds_left` (adds still allowed this week, from the host or the league card minus adds made) and the league's `il_slots` and `il_eligible_statuses` in `league`. The result has `best_use_of_adds`: the best group of moves within the adds left, found by re-simulating the combined roster (never by adding up single moves). With `adds_left` 0 it says there is nothing to do this week. A move that lowers the weekly win chance is never listed or picked; if no move helps, it says so. Tell the user when the ranked moves outnumber the adds.
- A roster player whose host status is one the league lets into IL moves to an open IL slot, which frees his roster spot (`il_moves`, `open_spots`). While a spot is open an add needs no drop (`drop` is null in the move). Nothing is assumed when the league's IL rules were not sent.
- `breaks-slot` in `not_ranked`: every drop that makes room for this player would leave a required lineup slot (named in `empty_slots`) with nobody eligible. Relay the explanation; he is never recommended.

## Positions, slots, injuries and statuses

**Two-week matchup periods** (NBA Cup knockout week, All-Star week): send the league card's `matchup_periods` as `league.matchup_periods`. Each such period then counts as one matchup with all its games and luck scaled for its length; the near-term horizon counts it as one entry of `horizon_weeks`. When the current period is one of them, say so before the numbers.
- If the league card has `slots`, send them as `league.slots` (this replaces `lineup_slots`; send one or the other, never both with different numbers). Then every player on your roster, every opponent player and every candidate needs `positions` exactly as the host shows his eligibility (`"positions":"PG,SG"`), read in the same pass as the roster. The engine then fills the lineup by position, picks the best fit each week and shows each starter's `slot`. A player with no positions can only fill a UTIL slot, and the output warns that the empty-slot check is off.
- Send each player's host injury tag as `"injury":"OUT"` (or GTD, DTD) and the date the host shows for his return as `"return_date":"2026-11-27"`. **Read these live every time and never reuse them from an earlier run**: a status can be cleared at any time. OUT with a return date uses that date; OUT with no date is counted as out for the rest of this week and back next week, and the output says that is an assumption; GTD/DTD counts as playing and is flagged. If a player's status changed since the page was read, the user tells the analyst and you correct the request.
- After a return, a player's first 3 games count at 80% (an assumption, not measured; the user can change it with `ramp`, or turn it off with `"ramp":false`).
- Today's date for these windows is `as_of` (default: the data file's date).

## Daily-lock leagues

When the league sets lineups every day (the league card's `lineup` is `daily`; most Yahoo and ESPN leagues), send `"lineup_lock":"daily"` in `league`. Waiver moves and `best_use_of_adds` are then scored day by day with the same model as the matchup's daily section. In those words when you explain it: **there is no fixed starter/bench line; each day the players placed in the counted slots (the league's starters, positions respected when `league.slots` and positions are given) count, and nobody else does that day.** So a bench player has value on the days a starter ahead of him has no game. The typical opponents are fielded the same way.

- Roster spots matter in this mode: a side left with more players than `roster_spots` drops its lowest-valued player(s), and open roster spots are filled with replacement-level players, as could be added from waivers. An add into an open roster spot is therefore measured against a replacement-level player in that spot, not an empty one.
- The assumptions say which model was used. If the data has no day-by-day schedule for the weeks used, a daily league is scored with the weekly model and the assumptions say so: tell the user.
- A weekly-lock league (`"lineup_lock":"weekly"`), or one sent without `lineup_lock`, is scored exactly as before: each lineup player's games all week, everyone else sitting.
- It takes longer: almost every candidate can count on some day, so almost none is skipped as bench-only (on 30 candidates, about 35 seconds instead of about 13). Send the best available, not more than needed.


## A punt the user has stated

Only when the user has **stated** that they punt categories, in this chat or as `strategy.punt` on their league card ("Stated strategy: punt FT%, TO"), send them as `waiver.punt`, for example `"punt":["FT%","TO"]` (host names work too). Never suggest a punt, never infer one from weak categories, and never add one the user did not state. If the card's strategy is a punt, say in one line that you are using it ("Using your stated punt of FT% and TO from your league card").

- The script refuses a punt in a points league (there are no categories), a category name it does not know (it names it) and a category the league does not score. Relay the message plainly; do not approximate.
- The overall numbers do not change with a punt. Punt fit is reported beside them.

## Run the analysis

Write the request as JSON and run the script with Node 18 or newer, using the live data file (refreshed every night):

```bash
echo '{"league":{"teams":14,"roster_spots":13},
  "roster":[{"name":"Jalen Brunson"},{"name":"Max Strus","status":"IL"}],
  "waiver":{"lineup_slots":10,"horizon_weeks":2,
            "candidates":[{"name":"Ryan Kalkbrenner"},{"name":"Isaiah Stewart"}],"top":8}}' \
  | node ../team-check/scripts/analyze.mjs --snapshot https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
```

(Use the path of the bundled script that is installed with this plugin: `skills/team-check/scripts/analyze.mjs`.) `horizon_weeks` is how many upcoming weeks to average, this week first (default 2, at most 4). If the download fails, run with `--snapshot ../team-check/data/snapshot.json` and tell the user the data may be out of date. If the script cannot run, say the analysis is unavailable and do not estimate.

## Show the waiver card (where the chat app can draw it)

Add `--waiver-card-html card.html` to the command above: the script still prints the JSON, and also writes the waiver card, a self-contained HTML fragment, to that file. Roto waivers have a card too (below).

- **When the chat app can draw inline visuals or artifacts** (Claude.ai, the Claude desktop app): show the fragment from the file **exactly as written**, first, then give the usual text answer below it. Do not edit it, restyle it or retype any number in it: every number on the card comes from the engine (`waiver.card` in the JSON holds the same numbers).
- **Everywhere else** (Claude Code in a terminal, ChatGPT, or when the file cannot be read or shown): skip the card and give the text answer only. The text answer is always complete on its own.

What it shows: the team name (send `team_name` in the request, as the league shows it), the league format (`9 categories`, the count of a custom list or `points`, with `daily lineups` in a daily-lock league) and the horizon the numbers cover (`this week`, `this matchup period`, or `next 2 weeks`); the week win chance as the roster stands, and beside it, only when the user stated a punt, the same with the punt counted as lost; then at most six pickups in the engine's own order, each "Add X → drop Y" (or "open roster spot"), its signed change in week win chance as a bar from zero, the added player's games in the first week or period, and the one or two categories the move changes most (in a points league, the change in expected week points instead), with the punt fit when a punt was stated. A line counts any further ranked moves, and one says how many candidates were left out because their best move adds nothing to the win chance or would leave a required lineup slot empty. When no move helps, the card says "No pickup raises your win chance" for the horizon, with no list. In a daily-lock league every number on it is the day-by-day one.

In a roto league the card covers the rest of the season: the team as it stands (expected roto points, expected place, chance to finish first and in the top few, and, with a stated punt, the expected roto points with the punt left out); then at most six pickups that raise expected roto points, in the engine's order, each "Add X → drop Y" (or "open roster spot") with its change in expected roto points as a bar, the change in the chance to finish first and in the top few (percentage points), and the one or two categories it changes most (expected roto points); a line counts further ranked pickups and one the candidates whose best move adds nothing. When none helps, the card says "No pickup raises your expected roto points" with no list.

### The streaming card (best use of adds)

When the user asks how to use their adds, about streaming, or which moves to make with the adds left this week, and the request has `waiver.adds_left`, also add `--streaming-card-html streaming.html` and show it **under the waiver card**, the same way: the fragment exactly as written where the chat app draws visuals, nothing elsewhere (`waiver.streaming_card` in the JSON holds the same numbers; `waiver.best_use_of_adds` is what it reads). Not in roto (no weekly adds model there).

What it shows: the week win chance as the roster stands → with the engine's group of adds (`best_use_of_adds`), with the signed change in points, over the same horizon as the waiver card; with a stated punt, the same with the punt counted as lost; the moves in the engine's order, each "Add X → drop Y" (or "open roster spot") with the added player's games in the first week or period; adds used vs adds left in the pill. When no add is left, or the group of adds does not raise the win chance, it says so plainly and shows no moves. It is advice: the user makes the moves on the league site; never make them for them. For streaming day by day in a daily-lock league, use the `matchup` skill's streaming plan (`matchup.daily.stream` with free agents only and `adds_left`; `league.adds_effective` from the league card): it gives the moves as dated steps (add X, drop Y on a day; later steps drop only the streamer it added) and its card shows who holds the streaming spot each day. Quote those steps as moves the user makes, with the three week win chances it gives (no moves, best single add, the plan); do not recite how the plan is found.

## Read the result

Look at the `waiver` object:

- `baseline_week_win_pct`: the user's weekly win chance as the roster stands, averaged over `weeks_used`.
- `moves`: best first, ranked by what the added player contributes. Each has `add`, the `drop` that serves it best, `week_win_pct` after the move, `delta_points` (change in weekly win chance, in percentage points, against the roster as it stands), `drop_only_points` (what dropping that player alone would do), `add_effect_points` (the add's own contribution: `delta_points` minus `drop_only_points`), `add_confidence`, `add_games_basis` (games of history behind the estimate) and `categories_delta_points` (the league's own categories for a custom list). In a points league there are no categories: `categories_delta_points` is absent and `expected_week_points_delta` gives the change in expected fantasy points for the week instead. Quote `add_effect_points` as the value of the add; if `drop_only_points` is large, say part of the gain comes from the drop.
- `punt_fit` (only when a punt was sent): `punted` and `baseline_week_win_pct`, the week win chance as the roster stands with the punted categories counted as lost every week. Each move then has `punt_fit` with `week_win_pct`, `delta_points` and `categories_delta_points` (non-punted categories only), and `best_use_of_adds` has `punt_fit` too. The ranking is still on the overall numbers.
- `add_confidence`: `low` means the estimate rests on few games. Say so.
- `add_basis` (and `players_basis` for every player named): what the player is valued on, `basis` (for example `last7+last15+season`), the games in each part and the projected minutes. When it has `role_change` (`from_mpg`, `to_mpg`, `window`), say it in the answer: "his minutes went from 28.4 to 12.9 this season; he is valued on the new role".
- `not_ranked`: every candidate not in `moves`, with a reason and a plain-words `explanation` (also `rank_if_added`, `would_replace`, `would_replace_rank`). Each is labelled "not counted by this model". Relay the `explanation`. `bench-only`: he would rank outside the counted lineup spots by weekly production (in a daily-lock league: on no day modelled would he be placed in a counted slot). `no-gain-from-add`: he would enter the lineup but is not above the player he replaces. Never say these players are useless, worth nothing, or have "no lineup effect". In a weekly-lock league the model counts only the best `lineup_slots` players each week and treats everyone else as sitting all week; say that plainly as a limit of the model. In a daily-lock league the explanation says he is credited on every day he would be placed in a counted slot. Give where he ranks and who he would replace, and never quote a win-chance number for them. `below-top`: ranked below the moves shown; say there are more and offer a longer list.
- A `delta_points` under about 1 is not a meaningful change: say "no real change". Quote the others as "about +N points".
- `games_source`: `schedule` means real game counts; `assumed` means an average week for everyone, so say the numbers are rougher.
- `schedule_incomplete`: true means a week still has NBA games with a team to be announced, so some game counts may be low. Say so first, before any number (see below).
- `names`: for any `ambiguous` or `not_found` player, ask the user which player they meant. Do not guess.
- `warnings`: players left out of the numbers (name not found or ambiguous). Say these first, before any result, and ask which player was meant. Hosts' short names ("M. Johnson Jr. (DAL, PF)") are accepted as typed; pass the team and position when the host shows them.
- `assumptions`: Do not recite these in the answer (no method notes, simulation counts, data sources or dates). Relay only one that changes what a number means: a player left out, a schedule not final, an estimated live score, a league setting the model does not count.

## How to talk about it

- **Schedule not final: say it first.** When `schedule_incomplete` is true, the first thing you say, before any pickup, drop or win-chance number, is that the NBA schedule for the weeks used still has games with a team to be announced, so some players' game counts, and these numbers, may be low.
- Lead with the best measured moves and what they do to the weekly win chance. Then say which categories each one moves, using the category deltas, in words.
- **Punt fit, when a punt was sent: say it right after each move's overall number, never instead of it.** For example: "Adding X for Y: about +3 points overall; with your stated punt of FT% and TO counted as lost, about +6." Use the non-punted category changes for the words about categories. Call the punt "your stated punt", never a finding or a recommendation. Do not re-rank the moves by punt fit yourself; if a lower-ranked move has the better punt fit, say both numbers and let the user decide.
- **Do not add advice of your own**: do not say a player "fits your build", do not suggest punting a category, and do not recommend moves that were not in the result. If the user asks for something the script did not measure (for example giving up a category), say it was not measured.
- Tell the user about the weekly add limit if the best moves outnumber the adds left, and let them choose; `best_use_of_adds` is the measured best group.
- A win chance is not a prediction: never present it as one. For streaming a roster spot for the days left in a week, use the `matchup` skill's streaming plan (daily option).
- This is entertainment and strategy help. It is not betting or financial advice.


## Points leagues

For a head-to-head points league, give `league.scoring` instead of `league.categories`: the stat names exactly as the host's scoring page shows them, each with its weight (negative for a penalty), for example `{"Points":1,"Rebounds":1.2,"Assists":1.5,"Steals":3,"Blocks":3,"Turnovers":-1,"Field goals made":0.5,"Field goals attempted":-0.5}`. Read the league's scoring settings page for these; do not guess. Never send both. The script stops and names any stat it does not track, and refuses a weight on a percentage or ratio (weight the made and attempted counts instead).
- The result has `custom_categories: true` and a `points` block: the weights and where the user's expected week points sit among typical teams (percentile and band). There is no per-category ranking. State `percentile_basis` (benchmark, counted set, IL players left out) before quoting the percentile.
- `matchup` gives `week_win_pct`, `week_tie_pct`, `week_loss_pct` and `expected_points` (you, opponent, margin). Say all three chances.
- A week already under way needs `so_far` with `you.points`, `opponent.points` and `games_left` per team (as in a category league).
- Technical fouls, flagrant fouls, ejections and quad-doubles are not tracked: put them in `league.scoring` anyway and the script leaves them out and says `NOT SCORED` in `assumptions`. Tell the user.
- Games caps and minimum-games rules are not modelled; say so if the league has one.

## Roto leagues

In a roto league (`league.format: "roto"`, standings and every roster as in the `team-check` skill) the same `waiver.candidates` list is scored by what each add does to the **rest of the season**: the output is `waiver.moves`, each with the best drop (or `null` when a roster spot is open), `delta_expected_points` (change in expected final roto points), `delta_first_pct` and `delta_top_pct` (points of chance to finish first and in the top places), and `categories_delta` (change in expected points per category). `waiver.baseline` is the team as it stands. `none_improve: true` means no candidate helps: say so. There is no weekly win chance and no add limit in this mode. Rest-of-season value counts every rostered player, with no bench or lineup limits, and a candidate's games are his share of his team's remaining games (an assumption). Never recommend a move on your own judgment; report these numbers only.

With a stated punt (`waiver.punt`), `waiver.punt_fit.baseline_expected_points` is the user's expected roto points with the punted categories left out, and each move has `punt_fit` with `expected_points` and `delta_expected_points` on the same basis. Places and finish chances are not recomputed for it: say the punt fit in roto points only, after the overall numbers.
