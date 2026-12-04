---
name: matchup
description: Weekly fantasy basketball head-to-head matchup for head-to-head category leagues (the standard nine or any custom list) and head-to-head points leagues; not for roto, which has no weekly matchup. Use when the user asks about this week's matchup, whether they will beat their opponent, or which categories they are likely to win or lose this week. Reads the user's roster and their opponent's roster, counts the real games each player has this week from the NBA schedule, and returns a win chance for each category and for the week (in a points league, expected points for each side and the week win chance).
---

# Fantasy basketball: this week's matchup

Compares the user's roster with their real opponent's for one week. A script does all the math: your job is to collect the rosters accurately, run it, and explain the result in plain words.

**Head-to-head category leagues with any mix of these categories** (PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO, plus FGM, FGA, FTM, FTA, 3PA, 3P%, OREB, DREB, PF, A/T, MIN, DD (double-doubles) and TD (triple-doubles)) are supported. Put the league's categories, exactly as the host names them, in `league.categories` of the request (for example `["Points","Rebounds","3-pointers made","Double-doubles"]`). Leave it out only for the standard nine. If a category is not on the list, the script stops and names it: say so plainly and do not approximate. A tie in the week is reported as a tie, not a win. Roto leagues have no weekly matchup (use the team-check, waiver and trade skills); points leagues use `league.scoring` (see below).

This skill is read-only. Never ask for a password and never send adds, drops, trades or lineup changes.

## What you need

1. **League settings**: number of teams, starters (players who count each week) and active roster spots. Use the user's **league card** (a pasted "FANTASY LEAGUE CARD", or `~/.fantasy-analyst/league.json`) if there is one; otherwise suggest the `setup` skill, and ask directly in the meantime.
2. **The user's roster**, IL players marked.
3. **The opponent's roster** for the week: find who the user plays this week on the matchup page, then that team's roster page. If the opponent is not known or cannot be read, run without one: the script then uses typical opponents, and you must say so.
4. **Which week, and how long the matchup period is.** Default is the current week (Monday to Sunday). For a future week, pass its Monday as `week_start`; the data covers about four weeks. Read the date range in the host's matchup header. When it spans more than 7 days (the NBA Cup knockout week and the All-Star week, when the host merges two NBA weeks into one matchup), pass its first Monday as `week_start` and its last day as `"period_end"` inside `matchup` (or send the league card's `matchup_periods` as `league.matchup_periods`; either works). Everything then covers the whole period: each player's games, the games left, the share left, the daily lineups, streaming and the luck.

## Getting the rosters: try every route, in this order

Read both rosters, the opponent and the live score **in one pass without asking for pasted text**: follow `../analyst/reading-a-league.md` (Yahoo matchup and team pages; ESPN `view=mMatchup` for the opponent and banked stats, and `view=mRoster` for both rosters). Ask the user to paste only when those routes fail. Move on only when the one before fails, and say why in a few words.

1. A connected league tool for that site.
2. Claude in Chrome, in the user's own signed-in browser (open the pages in a new tab).
3. The built-in browser or computer use; if a login is needed, ask the user to sign in themselves.
4. Text the user pastes from the roster and matchup pages.
5. Screenshots of those pages.
6. The user types the names.

**Before running anything, show both rosters and the league settings and ask the user to confirm.** Misread names are the most likely source of a wrong answer.

## A week already under way

Mid-week, read the live score from the matchup page (or ESPN's `scoreByStat`, see the reading guide) and pass it in, or the result restarts from 0-0 and ignores what is already banked. Also pass each team's games still to play, so every player gets his own team's remaining games (a player whose team plays four more times counts for more than one whose team plays once).

1. Get games left with the helper, from the first day not yet counted in the banked stats through the last day of the matchup period (Sunday, or the period's last day in a two-week period; today, if today's games have not started and the page does not show them):
   `node skills/matchup/scripts/games-left.mjs 2026-11-24 2026-11-29`  (prints `{"games":{"ATL":2,...}}`, team codes as in the data file; reads the public NBA scoreboard).
2. Add `so_far` inside `matchup` (needs a real opponent): both sides' banked stats, plus that `games`. Give made/attempted shots when the host shows them (exact):

```json
"so_far":{"games_left":{"ATL":2,"BKN":3},
  "you":{"pts":154,"reb":40,"ast":36,"stl":2,"blk":7,"fg3m":22,"tov":14,"fgm":48,"fga":114,"ftm":36,"fta":37},
  "opponent":{"pts":129,"reb":35,"ast":26,"stl":9,"blk":6,"fg3m":17,"tov":20,"fgm":49,"fga":102,"ftm":14,"fta":15}}
```

If the helper cannot run, use `"remaining_share"` instead of `games_left` (the page's games remaining divided by total, e.g. 34 of 43 = 0.79): rougher, because it gives every player the same share. Games in progress are in neither the banked stats nor the games left; say so.

**What the host shows decides the route, and the result always says which one it used (`matchup.live_score`):**

- **`exact`**: you gave `fgm`, `fga`, `ftm`, `fta` for both sides (ESPN's matchup page and box score usually show made/attempted; read them). Nothing is guessed.
- **`estimated`**: the host shows only percentages (Yahoo's matchup page shows FG% and FT%, not made/attempted). Give `"fg_pct"` and `"ft_pct"` instead of the four counts (0.47 or 47), with the other banked stats as usual:
  `"you":{"pts":154,"reb":40,"ast":36,"stl":2,"blk":7,"fg3m":22,"tov":14,"fg_pct":0.421,"ft_pct":0.973}`
  The engine estimates each side's banked attempts as the sum over the counted players of per-game attempts x games already played, and turns them into made shots with your percentage. Say plainly that the live score is **estimated**; do not present it as exact. If the user asks how far off it can be: measured on 2025-26 weeks, it moves the week's final FG% by typically under 0.1 points and FT% by about 0.2 (9 weeks in 10 within 0.4 and 1.0 points). A side can mix: counts for one shot type, a percentage for the other.
- **`fresh-week`**: neither counts nor percentages (or other banked stats) were usable, so the engine ignores `so_far` and simulates the whole week from 0-0. Say so first, and that what is already banked is not in the number. Ask the user for the percentages before settling for it.

In a league with custom categories, Points and made-shot categories are counted from made shots, so on the `estimated` route they are rougher than the other banked stats; the assumptions say so.

Check `matchup.so_far_counted` is true (it is false on `fresh-week`). In the answer, mention the live score only when it is `estimated` (one clause) or `fresh-week`. A player who returns mid-week is handled with a scenario (below); the engine does not guess it.

## Current form

Players are valued on their form for this week (minutes mostly from the last 7 and 15 days, production from the season). `players_basis` gives, for every player named, the parts used and the games in each. When a player has `role_change` (`from_mpg`, `to_mpg`, `window`), say the minutes change in the answer.

## Your lineup, scenarios and daily lineups

- **Your lineup**: if the user sets their own lineup (most do), pass the starters' names as `matchup.lineup`. The numbers then use exactly that lineup (`lineup_source: "user"`), and when the model's best fit would do better it is returned as `recommended_lineup` with its win chance: report it as a recommendation, not as what they must do. Without `matchup.lineup` the best-fit lineup is used (`"recommended"`). A lineup that cannot be seated in the league's slots is refused with the names that do not fit.
- **Scenarios** ("what if Embiid is out", "what if Giannis is back Thursday"): add `matchup.scenarios`, for example `[{"name":"Joel Embiid","returns":"2026-11-27"}, {"side":"opponent","name":"Nikola Jokic","out_until":"2026-11-26"}]`. Each player's games are reduced by the games his team plays while he is out (exact when the day-by-day schedule is available, spread evenly and flagged otherwise). **Always say these are the user's assumptions, not measured facts**; each affected player carries a `note` saying so. `games_lost` shows what was taken away. A `returns` date after the week ends takes all of that week's games, including days already past.
- **Daily-lineup leagues: quote the week win chance with daily lineups.** When the league sets lineups every day (`lineup` is `daily` on the league card), always send `matchup.daily` with a real `matchup.opponent`, and report `daily.baseline_week_win_pct` as the week win chance, called by its `daily.label`: "week win chance with daily lineups". Never call it a "daily win chance": it is the chance of winning the week, with lineups set day by day. Beside it, give `daily.likely_final`, from the same simulated weeks: in a category league `categories.most_likely` (the most likely final category score, for example "5-4", with `most_likely_pct`, how often it happens) and `categories.distribution_pct` (how often the user wins exactly 0, 1, ... categories; a tied category counts as not won); in a points league `expected_points` (you, opponent, margin). Say it as "most likely 5-4 (40% chance)". It fields both rosters day by day (a bench player starts on days a starter has no game). Do not quote the plain `week_win_pct` for these leagues: it ignores bench starts. The category chances come from the same simulated weeks: quote `daily.categories_pct` (and `daily.categories_tie_pct`, how often a category ends level), never the plain `categories`. `daily.compare_with_weekly` shows both numbers, how many extra games each bench adds, and `gap_points`, the gap step by step (`your_bench`, then `opponent_bench`); use it when the user asks why they differ, for example "your bench adds 7 games (+21 points), his adds 8 (-27)". If `compare_with_weekly.consistent` is false, say the daily number did not check out against the weekly one and give the warning from `daily.notes`. Without a real opponent roster the opponent is a weekly-total typical team and the number favours the user: say so. 2025-26 back-test: `docs/daily-vs-weekly.md`.
- **What the players will really play: read My Team.** The lineup the user has set for the days to come is on the league site's My Team page. Read it in the same pass as the roster and pass it as `matchup.daily.set_lineup` (`[{"date":"2026-11-27","starters":["Name", ...]}, ...]`, one entry per day with a set lineup; days with none use the best lineup among players with a game). Do the same with `opponent_set_lineup` when the opponent's page shows his lineup. Players on the page with no game that day add nothing: the week win chance with daily lineups counts exactly who is in a starter slot each day, not a fixed starter/bench line. Never change the lineup yourself: the skill is read-only.
- **When a re-run's number moves.** `daily.inputs` echoes what the number was computed from: `as_of`, `from`, `games_left` (games each lineup plays in the days left) and `live_score` (as sent). Do not comment on a number moving between runs. Only when the user asks why it moved, compare `daily.inputs` (and the rosters) with the earlier run's and say what changed in one line, for example "a day later, one game fewer left for each side, live score not updated". Do not guess beyond those inputs.
- **Set lineups vs the best lineup** (whenever `set_lineup` or `opponent_set_lineup` is sent): `daily.set_vs_best` gives `as_set_week_win_pct` (both lineups as set on the site), `your_best_week_win_pct` (the user's best lineup each day, the opponent as set) and `best_week_win_pct` (both at their best), the games each side plays as set vs best (`you`, `opponent`), and `missed`: each day and side where a starter slot is left to a player with no game while a benched player has one (`starters_with_no_game`, `benched_with_game`, `games_lost`). Report the three chances and list the missed days with the names. It is a measurement: say what the site lineup costs, and leave any change to the user. The headline number stays `daily.baseline_week_win_pct`.
- **Daily lineups and streaming** (daily-lock leagues): add `matchup.daily` with `start`/`bench` (name and the days), and/or `stream.candidates` (free agents, with `adds_left`). It models each day left, with the best lineup among the players whose teams play that day, and reports `lineup_by_day`, the effect of your starts and benches, a ranked list of streamers (what each does to the weekly win chance if added now and kept for the rest of the week), and `stream_plan`, the streaming plan for the days left (below). Candidates must be **free agents**: a player on waivers cannot be picked up the same day, so ask for or read only the free-agent list. Send the league card's `adds_effective` as `league.adds_effective` (`"same_day"`, the default and the rule for Yahoo and ESPN free agents, or `"next_day"` when an add plays only from the day after). Needs the day-by-day schedule: run `node skills/matchup/scripts/season-days.mjs <first day> <last day>` (the period's first and last day) and pass its `days` object as `schedule_days` at the top of the request. A weekly-lock league has no daily lineup: the engine refuses and says so. When `daily.rough` is true (under a third of the week left) say the numbers are rougher. In `streaming.moves` a streamer stays to the end of the week; `stream_plan` swaps him on later days.
- **The streaming candidates** are built around the categories that decide the week (issue #48): run the matchup once without `stream`, take the `in_play` and `swing` categories from `category_status`, read the free-agent list sorted by each one's stat over the last 7 or 15 days plus one list by percent rostered, and send them as `daily.stream.candidate_lists` (with `targets` when the user names categories they are going for) instead of `candidates`. The engine merges them (at most 60), players with games on the days you have an open lineup slot first. Recipes and sort parameters: "The free-agent pool" in `../analyst/reading-a-league.md`. `daily.streaming.pool` says how the pool was built: JSON only, say it only if asked.
- **What the user says about availability**, applied without asking: a player "not playing" or out of the rotation goes in `availability.exclude` (top level; never a streaming candidate, never in the category test), a doubtful one in `availability.doubtful` (counted at half his games, the user's assumption). The engine knows only host injury tags and the measured minutes change (`role_change`): a player benched without a tag is not known to it; say so once, in one short line, when you show streamers.

## Positions, slots, injuries and statuses

- If the league card has `slots`, send them as `league.slots` (this replaces `lineup_slots`; send one or the other, never both with different numbers). Then every player on your roster, every opponent player and every candidate needs `positions` exactly as the host shows his eligibility (`"positions":"PG,SG"`), read in the same pass as the roster. The engine then fills the lineup by position, picks the best fit each week and shows each starter's `slot`. A player with no positions can only fill a UTIL slot, and the output warns that the empty-slot check is off.
- Send each player's host injury tag as `"injury":"OUT"` (or GTD, DTD) and the date the host shows for his return as `"return_date":"2026-11-27"`. **Read these live every time and never reuse them from an earlier run**: a status can be cleared at any time. OUT with a return date uses that date; OUT with no date is counted as out for the rest of this week and back next week, and the output says that is an assumption; GTD/DTD counts as playing and is flagged. If a player's status changed since the page was read, the user tells the analyst and you correct the request.
- After a return, a player's first 3 games count at 80% (an assumption, not measured; the user can change it with `ramp`, or turn it off with `"ramp":false`).
- Today's date for these windows is `as_of` (default: the data file's date).

## Run the analysis

Write the request as JSON and run the script with Node 18 or newer, using the live data file (refreshed every night):

```bash
echo '{"league":{"teams":14,"roster_spots":13},
  "matchup":{"lineup_slots":10,"opponent":[{"name":"Nikola Jokic"},{"name":"Some Player","status":"IL"}]},
  "roster":[{"name":"Jalen Brunson"},{"name":"Max Strus","status":"IL"}]}' \
  | node ../team-check/scripts/analyze.mjs --snapshot https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
```

(Use the path of the bundled script that is installed with this plugin: `skills/team-check/scripts/analyze.mjs`.) Add `"week_start":"YYYY-MM-DD"` inside `matchup` for a week other than the current one. If the download fails, run with `--snapshot ../team-check/data/snapshot.json` and tell the user the data may be out of date.

If the script cannot run at all, say the analysis is unavailable. Do not estimate the numbers yourself.

## Show the matchup card (where the chat app can draw it)

**When the chat app can draw visuals, always add** `--card-html card.html` to the command above, whether or not the user asked for a visual: the script still prints the JSON, and also writes the matchup card, a self-contained HTML fragment, to that file. Put the opponent's team name and the host's name for the week in the request as `matchup.opponent_name` and `matchup.week_label` (labels only; no number depends on them).

- **When the chat app can draw inline visuals or artifacts** (Claude.ai, the Claude desktop app): show the fragment from the file **exactly as written**, first, then give the usual text answer below it. Do not edit it, restyle it or retype any number in it: every number on the card comes from the engine (`matchup.card` in the JSON holds the same numbers).
- **Everywhere else** (Claude Code in a terminal, ChatGPT, or when the file cannot be read or shown): skip the card and give the text answer only. The text answer is always complete on its own.

What it shows: the week and opponent with the live-score label (`exact`, `estimated` or `fresh-week`); the headline week win chance (with daily lineups in a daily-lineup league); the most likely final category score, or expected points in a points league; games left (you, them); each category's win chance (green at 60% or more, red at 40% or less, gray between); and a strip of the period's days with games per day (you / them), past days marked done and today highlighted.

### The daily lineup card (daily-lock leagues)

When the user asks who to start, how their lineups look each day, or who sits on which day, and the request has `matchup.daily`, also add `--lineup-card-html lineup.html`. Send `team_name` in the request (a label only). Show it **under the matchup card**, the same way: the fragment exactly as written where the chat app draws visuals, nothing elsewhere (`matchup.lineup_card` in the JSON holds the same numbers; `matchup.daily.lineup_grid` is the grid it reads).

What it shows: one row per player on the roster and one column per day left in the matchup period (fourteen in a two-week period, compressed to fit); each cell is **counted** (plays and is placed in a counted slot, with the slot when the league has named slots), **plays, not counted** (has a game but no counted slot is left for him, or the lineup set on the site leaves him out), **no game**, or **out** (on the injured list, out under an injury status read from the league page, or under the user's scenario); a ring marks players in the lineup the user set on the site, when `daily.set_lineup` was sent, so a set player with no game stands out. The bottom row counts the players counted each day: the same numbers as the matchup card's day strip. When a set lineup plays fewer games than the best lineup each day, the card says both (from `set_vs_best`). It is the lineup the engine fields for the week win chance with daily lineups: forced starts and benches are not applied to it. Describe it in words; never call a cell a recommendation to start or sit anyone beyond what it shows, and never set a lineup.

### The streaming card (daily-lock leagues)

When the user asks about streaming, who to pick up for the days left, or how to use their adds this week, and the request has `matchup.daily.stream` (with `adds_left` when the host shows it), also add `--streaming-card-html streaming.html`. Show it **under the matchup card** (and under the lineup card when that is shown), the same way: the fragment exactly as written where the chat app draws visuals, nothing elsewhere (`matchup.streaming_card` in the JSON holds the same numbers; `matchup.daily.streaming` is what it reads).

What it shows: the week win chance with daily lineups now → with the streaming plan, with the signed change in points, and the three numbers side by side: no moves, the best single add kept all week, the plan; a strip of every day in the matchup period (fourteen in a two-week period, in two rows) with who holds the streaming spot that day (counted, plays but not counted, or no game) and a ring on each day an add is made; then the moves in order, each with its day (the latest day that loses nothing), "Add X → drop Y" (or "open roster spot"), when to make it ("Make the move today.", or "No rush: make the move after tonight's games, by Mon Dec 7. Waiting keeps 1 game.") and the days the added player plays while he holds the spot; days before today are blank unless the host's transaction date was given (`daily.stream.acquired`: `[{name, date}]`, the day each player joined the roster); adds used vs adds left in the pill; then the next single streamers the engine ranked (at most four), each one instead of the first add and kept all week, with its games and change. Each pick shows the two or three categories it moves most, with the sign (decided categories left out), a minutes flag when his role changed, and, with a live score, his expected totals over his games in the categories still in play; a last line gives the gap now in each category in play and lists the decided ones once ("No pickup changes: REB down 54"). When no streamer raises the week win chance, or no add is left, it says so plainly and shows no move. Never make the moves for the user.

### The streaming plan (`daily.stream_plan`)

The plan uses one roster spot for streamers within the adds left. `steps` are the moves in order; quote them as steps the user makes, on the day given, for example: "Mon Dec 21: add Jalen Suggs, drop Malik Monk. Tue Dec 22: add Santi Aldama, drop Jalen Suggs. Wed Dec 23: add Onyeka Okongwu, drop Santi Aldama." With `adds_effective` `"next_day"` the added player plays from the day after the move; say so once. **When to make each move** (`steps[].timing`, `streaming.moves[].timing`): every move is dated and scored on the latest day that loses nothing: the added player takes the spot on his first counted game, and the player dropped keeps every game before it. Quote `timing.text` beside the move, as given; when it says "Make the move today", say plainly that today is the day. When `games_kept` is above 0, moving today instead throws those games away (`if_today` has that number); never present the move as one to make now when the text says "No rush". The pickup could be taken by another team while waiting; that is the user's call, and you may say so in one clause. The first step may drop a rostered player (or use an open spot); every later step drops only the streamer the plan added, never another player. Give the three week win chances with daily lineups, as given: `no_moves_week_win_pct`, `single_add_week_win_pct` (the first add kept all week) and `plan_week_win_pct`, and adds as "You've used X of Y adds" (`adds_used` of `adds_left`). Each step raised the week win chance (`steps[].delta_points`, from the step before); `steps[].categories_delta_points` (and `streaming.moves[].categories_delta_points`, against no moves) give the change in each category's win chance from the same simulated weeks (points leagues: `expected_points_delta`): name the two or three categories that move most, never a decided one; `expected` (with a real opponent) is the added player's expected totals over the days he plays for you in each category still in play or swing, to set beside its gap; `role_change` flags a measured minutes change; when the plan uses fewer adds than are left, the next add did not raise it, so say only that no further add helps. Do not explain how the plan was found and do not recite method notes. Players already dropped are not added back. If the user's adds or free agents change, run it again; never present `streaming.moves` (single adds, each kept all week) as moves to make together.

## Read the result

Look at the `matchup` object:

- `categories`: whole percent of simulated weeks the user wins each category. `week_win_pct`: the percent of weeks they win 5 or more of 9. `distribution_pct`: how often they win exactly 0 to 9. Quote these as given.
- `opponent`: `roster` means the real opponent was used; `typical` means no opponent was read and these are typical opponents.
- `games_source`: `schedule` means each player's games this week come from the NBA schedule; `assumed` means an average week (3.4 games) for everyone, so say the numbers are rougher.
- `schedule_incomplete`: true means the NBA schedule for this week still has games with a team to be announced, so some game counts may be low. Say so first, before any number (see below).
- `matchup_period` (only in a period longer than a week): its `start`, `end` and `days`. All numbers cover the whole period.
- `category_status` (with the real opponent, any category list; issues #47, #54): each category `decided`, `in_play` or `swing`, with `win_pct`, `reach_pct` (the chance after the best realistic pickups for that stat by the side behind) and the live `gap` (yours minus theirs; percentages in percentage points, A/T in two decimals). Decided: even the side behind's best pickups leave it under 1% (once 35% of the period's games are played, `share_played`), or it is out of reach at any point. Swing: 30% to 70% and your best pickups move it 5 points or more. Everything else is in play. **Never quote a per-point change, or what a point is worth to the week, for a decided category**: name it once with its gap ("REB: down 54, no pickup changes it"). Measured thresholds: `docs/category-status.md`.
- `rosters.you` and `rosters.opponent`: every matched player with his team's `games` this week, `games_left` (when the week is under way), and `counted` (true if he is in the counted lineup; false for bench and IL). When the user asks who has how many games left, answer from this list.
- `names` (top level and inside `matchup`): for any `ambiguous` or `not_found` player, ask the user which player they meant. Do not guess. That player is left out of the totals until clarified.
- `warnings`: players left out of the numbers (name not found or ambiguous). Say these first, before any result, and ask which player was meant. Hosts' short names ("M. Johnson Jr. (DAL, PF)") are accepted as typed; pass the team and position when the host shows them.
- `matchup.assumptions`: Do not recite these in the answer (no method notes, simulation counts, data sources or dates). Relay only one that changes what a number means: a player left out, a schedule not final, an estimated live score, a league setting the model does not count.

## How to talk about it

**One rule: say only what changes what the user should do, or how much to trust a specific number.** Everything else stays in the JSON.

- **Order and length**: the card(s); then the week win chance in one line (with daily lineups in a daily-lineup league), the categories that decide it, any measured moves (the streaming plan's steps), and at most 2-3 notes. No closing summary.
- **Schedule not final: first.** When `schedule_incomplete` is true, the first line, before any number, is: "The NBA schedule still has games with a team to be announced, so some game counts may be low." In a two-week period add how many TBD games fall in it, in the same line.
- **Two-week matchup period**: right after any schedule line, "This is a two-week matchup (Nov 30 - Dec 13)." If the matchup header shows more than 7 days but the result has no `matchup_period`, the request is missing `period_end`: rerun it.
- **Explain like a fantasy player.** Lead with what decides the week: the categories still in play and how close they are. Say once, in one line, which categories are already decided ("REB and STL are settled"), and never give a number for a category that cannot change. Use `category_status` (decided, in play or swing) for this; without it (no real opponent), call no category decided.
- **Categories: percentages only.** List a category as "AST 48%", never with a word beside it ("Yours", "Likely lost", "Toss-up"); the card's bars show the rest. "Toss-up" may appear in a sentence for a category near 50%.
- **One model per answer.** In a daily-lineup league quote only the daily section: `daily.baseline_week_win_pct`, `daily.categories_pct`, `daily.likely_final`. Never put the plain `week_win_pct` or `categories` beside them.
- **Notes that may apply** (one short line each, after the schedule and period lines): names not found or ambiguous (ask which player); an estimated live score (one clause) or a fresh-week run; "You've used X of Y adds."; the user's scenario stated as theirs ("with Embiid back Thursday, as you said"); an OUT player with no return date ("counting X as out this week and back next week"); a typical opponent instead of the real one; an assumed schedule (`games_source: assumed`, rougher numbers); `consistent: false` on the daily check; a stale data file.
- **Never say**: "not a prediction", "measured, not certain", "you make the moves yourself", "read-only", "entertainment"; which model, simulation counts, luck, seeds, data sources, run-to-run differences, how the plan was found, or your own observations about the run.
- **Do not suggest moves** as your own judgment. If the user asks what to do, run the measured streaming plan, or the `waiver` or `trade` skill. Giving up a category is not measured: say so in one line.
- Use plain words. No z-scores or internal scores.

## Each-category leagues (`format: h2h_each_category`)

Send the card's `format` as `league.format` (and `tie_value` when it is not 0.5). In these leagues every category is its own win, loss or tie in the standings, so the week has no single win to chase: the headline is expected categories won, not the week win chance.
- **The headline**: `each_category.expected_categories_won` ("Expected categories won this week: 4.3 of 9"); in a daily-lineup league `daily.each_category` instead (same rule as above: one model per answer). Beside it, `most_likely` with `most_likely_pct` ("most likely 5-4, 22%"; drop a "-0" tie count), and `results_pct` when the user asks how likely each result is. A tied category counts as `tie_value` (half) in the expected number.
- **Each category**: its win chance as usual, and its tie chance from `category_ties_pct` (daily: `daily.categories_tie_pct`) only when it is 5% or more ("STL 46%, 8% tie").
- **Never quote** `week_win_pct` or `daily.baseline_week_win_pct` in these leagues: the week is not one win.
- **Streaming**: moves and plan steps rank by expected categories won. Quote `streaming.baseline_expected_categories`, each move's `expected_categories` and `delta_categories` ("+0.14 categories"), `categories_delta` for the two or three categories that move most (never a decided one), and `stream_plan.each` (`no_moves`, `single_add`, `plan`, `delta_categories`) for the plan. The streaming card shows the same numbers.
- An answer with the engine's format warning (no `format` on the card): give the warning first, in one line, then the numbers.

## Custom category lists

When `league.categories` is not the standard nine, the result has `custom_categories: true` and these differences apply:
- `matchup.week_win_pct`, `week_tie_pct` and `week_loss_pct` are reported separately. Say all three; a tie is not a win.
- `matchup.categories` is keyed by the league's own category codes.
- A week already under way needs `so_far` with `you` and `opponent` in base stats: made and attempted shots (`fgm`, `fga`, `ftm`, `fta`, `fg3m`, `fg3a`), `oreb`, `dreb`, `ast`, `stl`, `blk`, `turnovers`, `pf`, `minutes`, `dd`, `td`. Percentages and ratios are rebuilt from those, so read the made and attempted numbers when the page shows them. If it shows only FG% and FT% (Yahoo), give `fg_pct` and `ft_pct` for the sides instead: the live score is then labelled estimated (see above). Only the stats this league's categories use are required. The script names any that are missing.
- If the script says the data file has no stat yet (for example `dd_rate`), report that plainly; the nightly update adds it.


## Points leagues

For a head-to-head points league, give `league.scoring` instead of `league.categories`: the stat names exactly as the host's scoring page shows them, each with its weight (negative for a penalty), for example `{"Points":1,"Rebounds":1.2,"Assists":1.5,"Steals":3,"Blocks":3,"Turnovers":-1,"Field goals made":0.5,"Field goals attempted":-0.5}`. Read the league's scoring settings page for these; do not guess. Never send both. The script stops and names any stat it does not track, and refuses a weight on a percentage or ratio (weight the made and attempted counts instead).
- The result has `custom_categories: true` and a `points` block: the weights and where the user's expected week points sit among typical teams (percentile and band). There is no per-category ranking. State `percentile_basis` (benchmark, counted set, IL players left out) before quoting the percentile.
- `matchup` gives `week_win_pct`, `week_tie_pct`, `week_loss_pct` and `expected_points` (you, opponent, margin). Say all three chances.
- A week already under way needs `so_far` with `you.points`, `opponent.points` and `games_left` per team (as in a category league).
- Technical fouls, flagrant fouls, ejections and quad-doubles are not tracked: put them in `league.scoring` anyway and the script leaves them out and says `NOT SCORED` in `assumptions`. Tell the user.
- Games caps and minimum-games rules are not modelled; say so if the league has one.
