---
name: team-check
description: Fantasy basketball team health check for head-to-head category leagues (the standard nine or any custom list), head-to-head points leagues and rotisserie (roto) leagues. Use when the user wants to know where their fantasy basketball team is strong or weak by category, how likely they are to win a typical week, or whether their roster is good. Takes a roster and league settings (from a saved league card or from the league site), compares the team with a simulated league, and returns a percentile for each category plus a win chance for each category and for the week (in roto, the expected finish and the chance of each place). Works with any league host.
---

# Fantasy basketball analyst

Gives a category-by-category health check of a fantasy basketball roster. A script does all the math. Your job is to collect the inputs accurately, run it, and explain the result in plain language.

**Head-to-head category leagues with any mix of these categories** (PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO, plus FGM, FGA, FTM, FTA, 3PA, 3P%, OREB, DREB, PF, A/T, MIN, DD (double-doubles) and TD (triple-doubles)) are supported. Put the league's categories, exactly as the host names them, in `league.categories` of the request (for example `["Points","Rebounds","3-pointers made","Double-doubles"]`). Leave it out only for the standard nine. If a category is not on the list, the script stops and names it: say so plainly and do not approximate. A tie in the week is reported as a tie, not a win. Roto leagues use `league.format: "roto"` (see the Roto section below); points leagues use `league.scoring` (see below).

## How a run goes, with an example (Yahoo, plugin connected)

Made-up players and numbers. The user asks: "How's my team looking?"

1. **Claude makes one call**, with no players and no stats: `yahoo_team_check({ team_key: "466.l.1001.t.3", cards: true })`. Nothing is read first and nothing is copied afterwards.
2. **The connector reads Yahoo, in code**: the league's settings (12 teams, 10 named slots, each category counts, daily lineups) and every team's roster in one read, with each player's positions, IL slot and injury tag. In a roto league it also reads every team's season totals from the standings, with made and attempted shots.
3. **The calculator runs in the same step** on exactly that data, against the real leaguemates' rosters only (issue #210): assists 2nd of 12 at 132.0 a week, blocks 11th of 12 at 21.5 a week, and 4th of 12 in the league by expected categories won a week (5.3 of 9) against an average leaguemate. If Yahoo sent a player without positions, it stops and names him instead of guessing.
4. **What comes back is trimmed** to what Claude needs: the league rank (`analysis.league_rank`), each player's confidence and values, the warnings, and the card as HTML in `cards_html.team_check`. With leaguemates read there are no simulated-draft percentiles (`ranking`, `percentile_basis`) and no typical-week simulation (`matchup`); those come back only with `league_rank: false` or when no leaguemates could be read, and are then about simulated teams, which you must say.
5. **Claude shows the card exactly as written and explains the finished numbers**: "Ranked against the other 11 teams in your league, whole roster counted, Player Z counted from Dec 20: assists are your strength, 2nd of 12 at 132.0 a week; blocks are the hole, 11th of 12. You're 4th of 12 overall, 5.3 of 9 categories a week against an average leaguemate. Player A and Player B carry your assists."
6. **What only the user says** goes into the same call, nothing else: "I'm punting FT%" becomes `punt: ["FT%"]`; "Player Z is back Dec 20" becomes `return_dates: [{ name: "Player Z", return_date: "2026-12-20" }]`.

Claude never types a roster into a request on this route, and never works out, estimates or rebuilds a number: the host's numbers or the calculator's, nothing else. The other routes below (browser, pasted text, ESPN) are for leagues the connector does not cover; on them Claude builds the request as described in "Run the analysis".

## What you need

1. **League settings**: number of teams, **starters** (players who count each week), and active roster spots (starters plus bench, not IL).
2. **The roster**: every player on the team, marking anyone on IL.

**Look for a league card first.** If the user pasted a "FANTASY LEAGUE CARD", or `~/.fantasy-analyst/league.json` exists, take the settings from it and show them in one line. If there is no card, suggest running the `setup` skill (it saves a card for next time), but do not block on it: read the settings from the league site, or ask directly. If the user did not name a skill at all, the `analyst` skill is the entry point that routes here.

**Read the roster without asking the user to paste it.** Follow `../analyst/reading-a-league.md` (per-host recipes for Yahoo and ESPN, and the full fallback ladder). In short, the first route that works, in this order:
0. **Yahoo leagues with the plugin's connector signed in: one call does it all (issue #172).** `yahoo_team_check` with the user's `team_key` reads the settings and every roster (and in roto the standings' totals), builds the request and runs the calculator itself. It returns `analysis` (the result, trimmed: every field below is in it), `notes` (pass on the ones that change an answer, such as a healthy player parked in an IL slot), `read` (what it read) and, with `cards: true` where the chat app draws visuals, `cards_html.team_check` (and `cards_html.standings` in roto): show each exactly as written, never save them to a file. **Do not read rosters and retype them into a request on this route.** Pass only what the user says: `punt` (their own stated punt, never suggested) and `return_dates` for their own players. `league_rank: false` skips the leaguemates' rosters. A player Yahoo sends without positions stops it by name (`positions_missing`): look him up with `yahoo_players` and ask the user only if Yahoo has none. An answer with `analyzed: false` has no result: say its `note`. Everything below about the request describes what the calculator reads; the routes after this one are for leagues the connector does not cover.
1. A connected league tool for that site. On Yahoo, the plugin's Yahoo connector piece by piece, only if `yahoo_team_check` is not available (`yahoo_league`, `yahoo_roster`, and `yahoo_league_rosters` for the league rank; see "Yahoo-linked mode" in `../analyst/reading-a-league.md`).
2. Claude in Chrome, in the user's own signed-in browser (open the roster page in a new tab).
3. The built-in browser or computer use; if a login is needed, ask the user to sign in themselves.
4. Text the user pastes from the roster page.
5. Screenshots of the roster page.
6. The user types the names.

Do not stop at the first failure: say why in a few words and try the next route. This skill is read-only. Never ask for a password, never type one, and never send adds, drops or trades.

**Before running anything, show the user the players you read and the league settings, and ask them to confirm** (not after `yahoo_team_check`, which reads them in code). Misread names are the most likely source of a wrong answer. Also confirm the league is head-to-head and read its category list or points scoring; for a roto league read the standings and every roster (see the Roto section). If fewer players are active than roster spots, ask whether someone is missing: an empty slot counts as an average player.

## Run the analysis

Write the request as JSON (`matchup.lineup_slots` is the number of starters for the weekly simulation; the percentiles count every active player, bench included, issue #209) and run the script with Node 18 or newer. Use the live data file first; it is refreshed every night.

```bash
echo '{"league":{"teams":12,"roster_spots":13},"matchup":{"lineup_slots":10},"roster":[{"name":"Nikola Jokic"},{"name":"Max Strus","status":"IL"}]}' \
  | node scripts/analyze.mjs --snapshot https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
```

If the download fails, the script uses the copy bundled with this plugin by itself: the result then has `snapshot.source` "bundled" and a warning, and the cards name it; tell the user.

If the script cannot run at all (no Node, no file access), tell the user the analysis is unavailable. Do not estimate the numbers yourself. If it fails because `node` is not found, it is the missing Node.js: say the one line in "Needs Node" in `../analyst/reading-a-league.md` instead.

## Show the team-check card (where the chat app can draw it)

**When the chat app can draw visuals, always add** `--team-card-html card.html` to the command above, whether or not the user asked for a visual: the script still prints the JSON, and also writes the team-check card, a self-contained HTML fragment, to that file. Put the team's name as the league shows it in the request as `team_name` (a label only; no number depends on it; in roto the standings' name is used).

- **When the chat app can draw inline visuals or artifacts** (Claude.ai, the Claude desktop app): show the fragment from the file **exactly as written**, first, then give the usual text answer below it. Do not edit it, restyle it or retype any number in it: every number on the card comes from the engine (`team_card` in the JSON holds the same numbers).
- **Everywhere else** (Claude Code in a terminal, ChatGPT, or when the file cannot be read or shown): skip the card and give the text answer only. The text answer is always complete on its own, including the `percentile_basis` sentence and the warnings.

What it shows: the team name with the league format (`9 categories`, the count of a custom list, `points` or `roto`); the chance to win a typical week (in roto, the expected place with roto points now and expected and the first and top-few chances); in a points league, expected week points against a typical team; one row per category in the league's order with a bar coloured by its band and its percentile (in roto, expected roto points); no band words, or one row for week points in a points league; and only the notes that change what a number means (players left out, an unfinished schedule, scoring the model does not count).

### The roto standings card (roto leagues)

In a roto league always also add `--standings-card-html standings.html` and show it **under the team-check card**, the same way: the fragment exactly as written where the chat app draws visuals, nothing elsewhere (`standings_card` in the JSON holds the same numbers; `team_check.table` is what it reads).

What it shows: every team in the league, one row each, sorted by expected final place: the expected place, the team, its roto points now, its expected final roto points as a bar (out of the most a team can score, teams × categories), and its chance to finish first and in the top few. The user's team is highlighted. When shooting totals so far were estimated from percentages, it says so. Quote other teams' numbers as given; never rank or judge them beyond what the table shows.

## Read the result

- `ranking`: the league's categories from strongest to weakest, each with a band and a rounded percentile. Quote the percentiles, not the unrounded numbers elsewhere in the output, and never the band words (elite, strong, neutral, weak): the band only colours the card's bar.
- `percentile_basis`: what every percentile is measured against. **Before the first percentile, say its `say` sentence in your own words**: the benchmark (teams from simulated drafts of a league the same size, not a rank in the user's league), the counted set (every active player, bench included) and who is left out (IL players by name). A category at the 1st percentile means weaker than almost every simulated team; never call it last place in the league.
- `percentile_basis.daily_lineups_note` (daily-lineup leagues): the percentiles count every active player as if each plays all his games, with no daily starter limit. Never use the team check to value one player (adding, dropping or trading him) in such a league; when the user asks that, say the note in one line and use the waiver or trade skill.
- Bands and percentiles answer "how strong is this roster for the season?": your whole active roster, bench included (IL left out), against simulated leagues of the same size, with no schedule, no game counts and no luck. They are not this week's win chance. The band (top 15%, then down to the bottom 40%) is data for the bar's colour; say the percentile. FG% and FT% bands rank the team's rate (made over attempted, as the matchup does), so shot volume alone does not lift them. The `matchup` percents answer "how likely am I to win this week?" (real game counts, luck, your starters), so a percentile and a win chance can differ: a low-percentile category can still be favoured in a week your players have many games, and a high one can lose a light week. Say which question each number answers, and when they differ, name the reason (games this week, or luck).
- `names`: how each typed name was read. On any `ambiguous` or `not_found` entry, **stop and ask before showing any result**: one short question, then wait for the answer. `ambiguous`: name every player in `candidates` ("JB: Jalen Brunson or Jaylen Brown?"). `not_found`: offer the names in `closest` ("Did you mean Jalen Brunson?"). Never pick one yourself; rerun with the player the user names. Nicknames and initials (JJJ, SGA, KAT, CP3, Melo...) can be passed as typed.
- `warnings`: players left out of the numbers (name not found or ambiguous). Say these first, before any result, and ask which player was meant. Hosts' short names ("M. Johnson Jr. (DAL, PF)") are accepted as typed; pass the team and position when the host shows them.
- `players`: each player's confidence. `none` means no usable NBA data, `low` means a small sample, and a player who missed last season (under 20 games) is valued from his most recent full season with this season's games; his `basis.missed_season` names both and his note says so ("Missed 2025-26: valued from 2024-25 and 5 games this season."); his one- or two-game return windows are left out. A rookie, or anyone with no completed NBA season, is judged on this season's games alone (see the note on that player) and is `low` until 15 games. Each player's `basis` says what he is valued on (recent windows, season, last season while this season is short) and the games in each; when it has `role_change`, say the minutes change in the answer. Mention these when they affect the answer.
- `baseline`: what the "average rostered player" yardstick is built from. Early in a season it blends last season with this one (`weight_current` is this season's share, which grows with games played). Mention it only if the user asks why numbers moved.
- `matchup`: the weekly head-to-head simulation against typical opponents. `categories` is the percent of simulated weeks you win each category, `week_win_pct` is the percent of weeks you win 5 or more of 9, and `distribution_pct` is how often you win exactly 0 to 9. These are whole percents: quote them as given. `games_source` says whether the games per player came from the NBA schedule or an assumed average week. When `matchup.schedule_incomplete` is true, say first, before the weekly numbers, that this week's NBA schedule still has games with a team to be announced, so some game counts may be low.
- `assumptions`: the plain-language list of what the result rests on. Do not recite these in the answer (no method notes, simulation counts, data sources or dates). Relay only one that changes what a number means: a player left out, a schedule not final, an estimated live score, a league setting the model does not count.

## How to talk about it

**One rule: say only what changes what the user should do, or how much to trust a specific number.** Everything else stays in the JSON.

- **Short words.** Lead with the number; no sentence where a label works. No note that does not change a decision: no "costs nothing", no disclaimers, no method text. Dates as "Sat Dec 12"; instructions as verbs ("Do after Sat Dec 12's games", "Add", "Drop").
- **Old data first.** When the result has `stale_data`, the first line is "Data is N days old." (N = `stale_data.days_old`). When `snapshot.source` is `bundled`, say "Offline copy of the data, from Nov 23." (the date of `snapshot.generated_at`). The cards show the same lines.
- **Order and length**: the card(s); then the week win chance in one line; the categories the team is built to win and the ones it is losing, with their percentiles; who drives the strongest and weakest ones, in words ("Jokic and Sengun carry your rebounds"; never quote the per-player values); at most 2-3 notes. No closing summary.
- **Schedule not final: first** (`matchup.schedule_incomplete`): "Some games still TBD: game counts may be low."
- **Say once what a percentile compares with**, in one clause, before the first one (`percentile_basis.say`: simulated drafts of a league the same size, not a rank in this league; IL players left out by name). A percentile answers "how strong for the season"; the week win chance answers "this week". When they differ, name the reason in one clause (games this week, or the matchup).
- **Categories: percentages or signed points only**, never a column or tag of words beside them ("Yours", "Likely lost", "Toss-up", "elite", "strong", "neutral", "weak"); the card shows the bars.
- **Notes that may apply** (one short line each): names not found or ambiguous (ask which player); a rookie (issue #212: counted as last season's average player until the day his note and the card give, then that average counts as his last season next to his own games; say it as the card does); a player with no usable data (`low`/`none`); a minutes change (`role_change`); a two-week matchup period (see Known limits); a scoring setting the model does not count; a stale data file.
- **Everything about strategy is measured, never your own judgment.** No punt, build, pickup, drop or trade suggestions, nothing "cheap to fix" or "easiest to win" unless a number says it. If the user asks, run `waiver` or `trade`; punts are never recommended (one line).
- Use plain words. No z-scores or internal scores.
- **Never say**: "not a prediction", "measured, not certain", "you make the moves yourself", "read-only", "entertainment, not betting advice"; which model, simulation counts, luck, seeds, data sources or dates, run-to-run differences, or your own observations about the run. Read-only is a rule you follow, not something you announce.

## Known limits (mention one only when it changes the answer for this roster)

- **Two-week matchup periods: warn first.** When the current matchup period is longer than a week (the league card's `matchup_periods`, or the host's matchup header spans more than 7 days: the NBA Cup knockout week and the All-Star week), say so before the numbers: the team check's weekly win chance is for a typical one-week matchup, and this period is one matchup over two weeks, with about twice the games. For this period's real matchup, point to the `matchup` skill, which models the whole period.

- A rookie (no completed NBA season) is judged on this season's games alone, which can swing early; a player with fewer than 5 games and no history counts as an average player (`none`). If the roster has one, say that player's number is less certain.
- Positions, injuries to starters, rest days and daily lineup limits are not modelled. The weekly simulation does use the real game counts when the data has the schedule.

## Data

The snapshot holds per-season averages for NBA players and the time it was generated (`snapshot.generated_at` in the result). It contains no game logs and no ownership data. When it is more than two days older than `as_of` (or today) during the season, the result has `stale_data` (`days_old`) and a warning, and every card says "Data is N days old."; tell the user first.


## Rank among the leaguemates (issue #99)

Read every other team's roster (see "All rosters" in `../analyst/reading-a-league.md`) and send them as `league_rosters`. The result then has `league_rank` (source `leaguemates`): every team, yours included, counted the same way over the next weeks of the real schedule (daily-lock leagues: the whole active roster with daily lineups, bench players starting on days a starter has no game; weekly-lock: every active player's games, bench included, issue #209).
- Before the first rank, say `league_rank.say` in your own words.
- `league_rank.categories`: per category `rank` (1 = best of `teams`), `you` and `league_avg`, an **average week** (`unit: "per_week"`, issue #208; FG% and FT% as 0-1). Quote the rank with the week's number and its unit ("REB: 3rd of 14, 182.4 a week"), never a percentile beside it, and never as a total over the span or with a window length such as "3.9 weeks". The card shows the same: each row is "182.4/wk · 3rd of 14".
- `league_rank.headline`: expected categories won a week against an average leaguemate (`expected_categories` of `of`; one-win leagues `week_win_pct`) and your `rank` in the league by it. `table` lists every team's number (yours marked `you`); name other teams only as the league shows them, and only to the user.
- `league_rank.left_out`: names not found on another team; say it in one line.
- Injured players (issue #117): every team's IL and OUT players count from the day they are back, with a 3-game ramp-up; send `injury` and `return_date` for them on your roster and in `league_rosters` whenever the host shows a return. With no date they are assumed back next week. `league_rank.il_note` says which of the user's players are counted from when (and how many leaguemates' were assumed back); say it in one line. Out for the season: never counted (`out_for_season`).
- The card shows the ranks and the headline against an average leaguemate.

If the rosters cannot be read, in a daily-lock league `league_rank` still comes back with source `simulated`: typical teams from simulated drafts, full rosters fielded day by day like yours, with `percentile` per category instead of `rank`. Say that it is against simulated teams, not their league. A weekly-lock league without rosters has no `league_rank`: use `ranking` as before. Whenever `league_rank` is present, quote it instead of `ranking` and `percentile_basis`. With source `leaguemates` (issue #210) those fields, `categories` and the typical-week `matchup` are not in the output at all: compare only with the real teams.

## A punt the user has stated

Only when the user has **stated** a punt, in this chat or as `strategy.punt` on their league card, send it as top-level `punt` (for example `"punt":["REB","BLK","FG%"]`; a chat statement overrides the card for that request), and say in one line that you are using it. Never suggest or infer one. The overall numbers do not change; `punt_view` adds the team counted over the kept categories only (issue #98):
- `punt_view.ranking`: the kept categories' percentiles. `punt_view.week` (with a weekly simulation): each kept category's win chance and, in each-category leagues, `expected_categories` out of `of` (the kept count).
- `punt_view.players` (nine categories): the active players by their category scores over the kept categories, weakest first, with `overall` beside it. When the user asks who is weakest or who to drop under their punt, read this list, not the overall one.
- With `league_rosters` too: `league_rank.headline.punt` (and `punt_view.league`) is expected categories won a week against an average leaguemate over the kept categories (`expected_categories` of `of`; one-win leagues `week_win_pct`) and your `rank` among the teams by it; every team's `punt_value` is in `table`. Lead with it and give the overall number beside it ("4.9 of 9 kept, 3rd; overall 5.9 of 11, 3rd"). The card's headline does the same.
- The card shows only the kept categories' rows and one line naming the punt ("Punting REB, BLK, FG%: 3.40 of 6 kept categories expected a week; rows show the 6 kept.").

## Each-category leagues (`format: h2h_each_category`)

Send `league.format` (and `tie_value` when it is not 0.5). The weekly headline is **expected categories won** against a typical team (`matchup.each_category.expected_categories_won`, with `most_likely`), not the week win chance: "Expected categories won in a typical week: 4.8 of 9 (most likely 5-4)". The percentiles and each category's win chance read as before.

## Points leagues

For a head-to-head points league, give `league.scoring` instead of `league.categories`: the stat names exactly as the host's scoring page shows them, each with its weight (negative for a penalty), for example `{"Points":1,"Rebounds":1.2,"Assists":1.5,"Steals":3,"Blocks":3,"Turnovers":-1,"Field goals made":0.5,"Field goals attempted":-0.5}`. Read the league's scoring settings page for these; do not guess. Never send both. The script stops and names any stat it does not track, and refuses a weight on a percentage or ratio (weight the made and attempted counts instead).
- The result has `custom_categories: true` and a `points` block: the weights and where the user's expected week points sit among typical teams (a percentile, and a band that is data only: never say the band word). There is no per-category ranking. State the `percentile_basis` before quoting the percentile, as above.
- `matchup` gives `week_win_pct`, `week_tie_pct`, `week_loss_pct` and `expected_points` (you, opponent, margin). Say all three chances.
- A week already under way needs `so_far` with `you.points`, `opponent.points` and `games_left` per team (as in a category league).
- Technical fouls, flagrant fouls, ejections and quad-doubles are not tracked: put them in `league.scoring` anyway and the script leaves them out and says `NOT SCORED` in `assumptions`. Tell the user.
- Games caps and minimum-games rules are not modelled; say so if the league has one.

## Roto leagues (season-long rotisserie)

Roto has no weekly winner: every team is ranked in each category on season totals, a rank pays points (best of N teams = N, worst = 1, ties split the points), and the most points wins. The script projects the rest of the season. Ask for it by setting `league.format` to `"roto"`.

**What to read** (see `../analyst/reading-a-league.md`, "Roto leagues"): the standings page (every team's name and season totals for each category) and **every team's roster**, plus your own roster. Put it in the request:

```json
{"league":{"teams":10,"roster_spots":13,"format":"roto","categories":["Points","Rebounds","Assists","Steals","Blocks","3-pointers made","Field goal percentage","Free throw percentage","Turnovers"],
  "standings":[{"team":"My Team","me":true,"totals":{"Points":9120,"Rebounds":3410,"Assists":2100,"Steals":690,"Blocks":410,"3-pointers made":1020,"FGM":3400,"FGA":7100,"FTM":1800,"FTA":2300,"Turnovers":1050}},
               {"team":"Other Team","roster":[{"name":"Jalen Brunson"}],"totals":{"Points":8800,"FG%":0.471,"FT%":0.79}}]},
 "roster":[{"name":"Nikola Jokic"}]}
```

- Exactly one team has `me: true`; its roster is the top-level `roster`. Every other team needs its `roster`.
- Counting categories need their total. For FG%, FT% (and 3P%, A/T) give the **made and attempted counts** (`FGM`+`FGA`, `FTM`+`FTA`, `3PM`+`3PA`, `AST`+`TO`) when the host shows them (ESPN's data does). When the host shows only the percentage (Yahoo), pass the percentage: banked attempts are then estimated and the output says `SHOOTING ESTIMATED`; say so.
- The script needs the day-by-day NBA schedule (it is in the live data file, `schedule.days`), or `roto.games_left` per NBA team. Roto leagues have no `matchup`.

**Read the result** (`roto: true`):
- `team_check`: `current_points`, `expected_points` (final roto points), `expected_place`, `finish_pct` (whole percent chance of each finishing place, first to last), `first_pct` and `top_pct` (top `basis.top` places, default 3). `categories` gives each category's current rank, expected final rank, expected points and a band (by expected points in that category; data only, never said). `table` lists every team's current and expected points and first / top chances.
- Quote the percents as given.
- `assumptions` and `basis`: Do not recite these in the answer (no method notes, simulation counts, data sources or dates). Relay only one that changes what a number means: a player left out, a schedule not final, an estimated live score, a league setting the model does not count. In roto that includes a games-played cap or a daily lineup limit in the league: every rostered player counts here.
- The calibration of these numbers is in `docs/roto-method.md`. Do not claim more precision than it shows.
