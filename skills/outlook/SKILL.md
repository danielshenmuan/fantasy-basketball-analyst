---
name: outlook
description: Rest-of-season and playoff outlook for head-to-head fantasy basketball leagues. Use when the user asks about making the playoffs, their seed, a bye, their title chances, how many wins they will finish with, or how a pickup or trade changes their playoff odds. Reads the league's standings, remaining matchups and playoff rules and returns projected wins, playoff chance, seed chances and a title chance. Measured.
---

# Fantasy basketball: rest of season and playoffs

Plays the rest of the season out many times: each remaining week's win chance comes from the same weekly simulation the `matchup` skill uses, then standings and the playoff bracket are applied. A script does all the math. **Never estimate odds yourself.** Read-only: never send adds, drops, trades or lineup changes.

## Yahoo leagues with the plugin's connector: one call (issue #175)

When the connector is signed in, this is the first and only route for a Yahoo league (#151). `yahoo_analyze_outlook` with the user's `team_key` reads the record, every team's record, the remaining regular-season matchups with each opponent's roster (positions kept), the playoffs, the live score of the week under way and the NBA schedule, builds the request and runs the calculator itself. It returns `outlook` (the same object as below, under "Read the result"), `record`, `warnings`, `notes` (pass on any that change what a number means) and `read` (what it read). Add `cards: true` when the chat app can draw visuals and show `cards_html.outlook` exactly as written; never save it to a file.

- **Do not read the league and retype it into a request on this route.** Claude never copies a roster, a record or a score, so nothing can be lost on the way, and never estimates or rebuilds a number that already happened.
- Pass only what the user says: `move` by names (`{add, drop}` or `{give: [...], get: [...]}`; the connector reads each player from Yahoo, with his positions), and `return_dates` (`[{name, return_date}]`) for a player of theirs, or one the move brings in, who is OUT with no return date, after asking once as in item 2 below.
- No confirmation step before the run: nothing was typed, so there is nothing to check. Show what it read only if the user asks.
- An answer with `analyzed: false` has no result (league not started, no playoffs, regular season over): say its `note`. A player Yahoo sends without positions stops the run by name: look him up with `yahoo_players` and ask the user only if Yahoo has none. A name in `move` or `return_dates` that is not found stops it with a plain message: ask the user which player they mean.

### How a run goes, with an example

Made-up players and numbers. The user asks: "Will I make the playoffs if I pick up Player X for Player Y?"

1. **Claude makes one call**, with no players and no stats: `yahoo_analyze_outlook({ team_key: "466.l.1001.t.3", move: { add: "Player X", drop: "Player Y" }, cards: true })`. Nothing is read first and nothing is copied afterwards.
2. **The connector reads Yahoo and the NBA schedule, in code**: the standings (you 33-19-2 in categories), 14 remaining matchups with each opponent's roster and positions, the playoffs (6 teams from Mar 8), this week's live score with tonight's games split out (#140), Player X from Yahoo's player search with his positions, and the schedule to the end of the season (from the data file).
3. **The calculator runs in the same step** on exactly that data: projected record 160-110-6, playoff chance 74.5%, title 12.1%; this week 61% from the live score; with the move 74.5% → 78.0% (+3.5).
4. **Claude explains the finished numbers**: the card, then "Playoffs 74.5%, projected 160-110-6. Title 12.1%. Picking up Player X for Player Y: 74.5% → 78.0% (+3.5)."
5. **What only the user knows** goes into the same call, nothing else: "Player Z is back Dec 21" becomes `return_dates: [{ name: "Player Z", return_date: "2026-12-21" }]`.

The rest of this page describes what the calculator reads, for leagues the connector does not cover (pasted rosters, ESPN, Yahoo without the connector).

## What you need (other routes)

Read these in one pass from the league (follow `../analyst/reading-a-league.md`; try every route in the usual order); ask the user only for what cannot be read. On Yahoo with the connector, use `yahoo_analyze_outlook` above instead (`yahoo_outlook` only lists the raw reads, for a request built by hand):

1. **League settings** (the league card or the `setup` skill): teams, roster spots (`roster_spots`: starters plus bench, **not** IL slots; IL slots are `il_slots`), slots, categories or scoring, **playoff teams, the first playoff week, tiebreaker** and the lineup lock. Send the card's `season_end` and `playoffs` as `league.season_end` and `league.playoffs` too: a week in `remaining` after `season_end` is left out, and `league.playoffs` fills `outlook.playoffs` where it leaves `first_week` or `teams` out.
   **Two-week matchup periods** (NBA Cup knockout week, All-Star week): send the league card's `matchup_periods` as `league.matchup_periods`. Each such period then counts as one matchup with all its games and luck scaled for its length. List each period once in `remaining`, by its first Monday (a second week inside it is left out, and the assumptions say so).
2. **Your roster** (with `positions` when the league has slots, and each player's live injury tag and return date, as in the `matchup` skill). For a player tagged OUT with no return date, ask the user once whether they know when he is back (a news report will do) and send it as `return_date`; without it the season is played out both ways (`out_no_date`).
3. **Your record** so far (wins, losses, ties) and, if the host shows it, your value of the league's tiebreaker (for example total category wins or points for).
4. **Every other team's record** (and tiebreaker value) from the standings page. Without them the output has only your projected wins, and says so.
   **In the same read, the live score of the matchup under way** (when it started before today): both sides' banked stats and each NBA team's games left, exactly as the `matchup` skill reads them for `matchup.so_far`. Send it as `outlook.so_far` (same shape, with `games_left`), with that week's opponent roster in `remaining[0].opponent`. The first matchup is then scored from the live score plus the games left; without it that box is marked "fresh week" (scored from 0-0).
5. **Your remaining regular-season matchups** from the schedule page: the Monday of each week and, where the host shows it, that opponent's roster. A week without a roster uses a typical opponent.
6. **The day-by-day NBA schedule** to the end of the season: `node skills/matchup/scripts/season-days.mjs <today> <last playoff day>` prints `{"days":{...}}`; pass that object as `schedule_days` at the top of the request. Without it, weeks beyond the data file's schedule use an average week of games and are marked `assumed`.

**Before running anything, show the roster, record, standings, remaining opponents and playoff rules and ask the user to confirm** (not after `yahoo_analyze_outlook`, which reads them in code).

## Run the analysis

```bash
echo '{"team_name":"Pick and Roll Call","league":{"teams":12,"roster_spots":13,"slots":["PG","SG","G","SF","PF","F","C","C","UTIL","UTIL"]},
  "roster":[{"name":"Jalen Brunson","positions":"PG"}],
  "schedule_days":{"2026-11-23":["ATL","BOS"]},
  "outlook":{"record":{"wins":5,"losses":3,"tiebreak_value":41},
    "remaining":[{"week_start":"2026-12-07","opponent_name":"Glass Cleaners","opponent":[{"name":"Nikola Jokic","positions":"C"}]},{"week_start":"2026-12-14"}],
    "playoffs":{"teams":6,"first_week":"2027-03-08","tiebreaker":"total category wins"},
    "standings":[{"team":"Team A","wins":6,"losses":2,"tiebreak_value":47}],
    "move":{"add":{"name":"Isaiah Stewart","positions":"C"},"drop":"Max Strus"}}}' \
  | node ../team-check/scripts/analyze.mjs --snapshot https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
```

(Use the bundled script: `skills/team-check/scripts/analyze.mjs`.) `outlook.move` accepts `add`/`drop` or `give`/`get`, each player as a name or `{name, ...}` (the trade tool's lists work as they are), and re-runs the whole season with the change. `weeks` (default 2000 per week) and `runs` (default 5000) set the simulation size; a long season is slow, so keep the defaults. If the script cannot run, say the analysis is unavailable. If it fails because `node` is not found, it is the missing Node.js: say the one line in "Needs Node" in `../analyst/reading-a-league.md` instead.

## Show the outlook card (where the chat app can draw it)

**When the chat app can draw visuals, always add** `--outlook-card-html card.html` to the command above, whether or not the user asked for a visual: the script still prints the JSON, and also writes the outlook card, a self-contained HTML fragment, to that file. Put the user's team name in the request as `team_name`, and each remaining opponent's team name as `opponent_name` in its `remaining` entry (labels only; no number depends on them).

- **When the chat app can draw inline visuals or artifacts** (Claude.ai, the Claude desktop app): show the fragment from the file **exactly as written**, first, then give the usual text answer below it. Do not edit it, restyle it or retype any number in it: every number on the card comes from the engine (`outlook.card` in the JSON holds the same numbers).
- **Everywhere else** (Claude Code in a terminal, ChatGPT, or when the file cannot be read or shown): skip the card and give the text answer only. The text answer is always complete on its own.

What it shows: the team name with its record, current place and the league format; the playoff chance with projected wins beside it, then the bye chance (when the bracket has byes) and the title chance; the chance of each playoff seed and of missing the playoffs; one box per remaining matchup with the opponent and that week's win chance (green at 60% or more, red at 40% or less; a two-week period is one box with both weeks' dates; an opponent in italics is a typical team, its roster not read; the matchup under way says "live" when scored from the live score, "fresh week" when not); the move, when one was asked, as before → after for the playoff chance, wins and title chance (when the move brings in a player OUT with no return date, twice: him back next week, and him out a month); and one line when a remaining week's NBA schedule still has games with a team to be announced. With a player OUT and no return date, one line under the headline numbers gives the return they assume and the same numbers with him out a month. Without standings it shows projected wins and the week boxes only.

## Read the result

Look at the `outlook` object:

- `expected_final_wins` and `final_wins_pct` (chance of each final win total).
- `per_week`: each remaining week's win and tie chance (`current`: the matchup under way, `live` from the live score or `fresh` from 0-0; on `fresh`, say the live score was not counted), whether the opponent was a `roster` or `typical`, and `games_source` (`assumed` means no schedule for that week: say the number is rougher). A week with `schedule_incomplete: true` still has NBA games with a team to be announced.
- `schedule_incomplete`: true when any remaining week's NBA schedule still has games with a team to be announced, so some game counts may be low. Say so first, before any number (see below).
- `playoffs` (needs standings): `make_pct`, `bye_pct`, `seed_pct` (chance of each seed), `round_win_pct` (chance of winning each round you play, given you are in it), `title_pct`, and `tiebreak_decides_pct` (how often your spot hung on a tie in the record, which the tiebreaker or a coin flip settled).
- `back_from_il`: your IL players assumed back and when (`source` `given`: your or the host's date; `assumed`: no date, back next week and also scored out a month); `out_for_season`: IL players the host lists out for the season, never back. The card's first note says it ("Back from IL: Duren Dec 21, LaVine Dec 21 (your dates)"): relay it, since it changes what the numbers mean.
- `out_no_date`: your own players tagged OUT with no return date. The numbers above assume them back next week (`back_next_week`); `if_out_a_month` gives projected wins, playoff and title chance with them back on `out_a_month`. Quote both, each with its return.
- `move`: the same numbers with the change, `delta_wins`, `delta_playoff_points` and `delta_title_points`. Quote it as a difference between two simulations. The title chance can move while the projected wins stay flat, because playoff rounds are simulated against a typical team in the playoff weeks: `move.week_delta_points` is the move's average change in the regular-season weeks' win chance, `move.round_delta_points` its change in each playoff round (`move.round_week_win_pct` beside `playoffs.round_week_win_pct`). When they part, the card's move line says so (issue #186); pass that on rather than calling the title number odd. When the move brings in a player tagged OUT with no return date, `move` assumes him back next week and `move.if_out_a_month` (`players`, `out_a_month`) is the same move with him out a month, your own roster as in the headline: quote both lines ("Back Dec 7: 74.5% → 81.1% (+6.6)", "Out a month: 74.5% → 70.2% (−4.3)").
- `move.il_full`: received players OUT or IL while every IL slot is taken; with the move they take an active roster spot, as in a trade. The card's move block says it ("IL full: you'd need to free a spot for Duren."): relay it.
- `assumptions`: Do not recite these in the answer (no method notes, simulation counts, data sources or dates). Relay only one that changes what a number means: a player left out, a schedule not final, an estimated live score, a league setting the model does not count. Other teams' remaining games are coin flips (their rosters are not known): mention it only when the user asks how other teams are counted, or why a strong rival looks low.

## Each-category leagues (`format: h2h_each_category`)

Send `league.format` (and `tie_value` when it is not 0.5). The record is a category record (every category of every week is a win, loss or tie), so send it as the host shows it ("120-100-6"). The result then has `each_category` (categories a week and the tie value), `expected_final_record` (the projected final category record: quote it as "Projected record 152-130-6"), and for each remaining week `expected_categories` and `most_likely` (quote "4.6 of 9 expected"; not `win_pct`). Playoff, bye, seed and title chances are read from the category record with the league's tiebreaker, as usual. A move has its own `expected_final_record`. If `assumptions` says the record is not a multiple of the category count, the format on the card is probably wrong: say so first and offer to run setup again.

## How to talk about it

**One rule: say only what changes what the user should do, or how much to trust a specific number.** Everything else stays in the JSON.

- **Short words.** Lead with the number; no sentence where a label works. No note that does not change a decision: no "costs nothing", no disclaimers, no method text. Dates as "Sat Dec 12"; instructions as verbs ("Do after Sat Dec 12's games", "Add", "Drop").
- **Old data first.** When the result has `stale_data`, the first line is "Data is N days old." (N = `stale_data.days_old`). When `snapshot.source` is `bundled`, say "Offline copy of the data, from Nov 23." (the date of `snapshot.generated_at`). The cards show the same lines.
- **Each-category leagues: a move's change is category wins** ("+1.6 category wins"), as the card shows it.
- **Order and length**: the card; then the playoff chance and projected wins in one line; the seed and title chances; the move before → after when one was asked; at most 2-3 notes. No closing summary.
- **Schedule not final: first.** When `schedule_incomplete` is true, the first line names the remaining weeks (from `per_week`) with games still TBD, in one line: "Some games still TBD: game counts may be low."
- Say chances, never "safe" or "doomed".
- **Notes that may apply** (one short line each): no standings read (only projected wins); `tiebreak_decides_pct` large (the tiebreaker matters; quote it as the league states it); weeks on an assumed schedule (rougher); an OUT player with no return date (`out_no_date`: both numbers, each with the return it assumes); names not found or ambiguous.
- **Do not add advice of your own** (which category to give up, who to target): only what the script measured. A punt is never recommended.
- **Never say**: "not a prediction", "measured, not certain", "you make the moves yourself", "read-only", "entertainment, not betting advice"; which model, simulation counts, luck, seeds, data sources or dates, run-to-run differences, or your own observations about the run. Read-only is a rule you follow, not something you announce.
