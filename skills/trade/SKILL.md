---
name: trade
description: Fantasy basketball trade help for head-to-head category leagues (the standard nine or any custom list), head-to-head points leagues and rotisserie (roto) leagues. Use when the user has a trade offer to evaluate, wants to know whether a trade helps them, or wants trade ideas with another team. Scores a trade by how it changes the user's week win chance over the rest of the season (with the next two weeks beside it), or in roto their expected roto points and finish (and the other team's, when their roster is known), counting each player's real games from the NBA schedule, and can search offers (one-for-one, or packages of up to three players a side; selling a named player) that help the user without hurting the other team.
---

# Fantasy basketball: trades

Scores trades by what they do to a team's chance of winning a week. A script does all the math. Every number is a difference between two simulations of the same weeks, one with the trade and one without. **Never judge a trade from your own opinion: only report what the script measured.**

**Head-to-head category leagues with any mix of these categories** (PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO, plus FGM, FGA, FTM, FTA, 3PA, 3P%, OREB, DREB, PF, A/T, MIN, DD (double-doubles) and TD (triple-doubles)) are supported. Put the league's categories, exactly as the host names them, in `league.categories` of the request (for example `["Points","Rebounds","3-pointers made","Double-doubles"]`). Leave it out only for the standard nine. If a category is not on the list, the script stops and names it: say so plainly and do not approximate. A tie in the week is reported as a tie, not a win. Roto leagues use `league.format: "roto"` (see the Roto section below); points leagues use `league.scoring` (see below).

This skill is read-only. Never ask for a password, never propose or accept a trade in the league for the user, and never send messages for them.

## What you need

1. **League settings**: teams, starters and active roster spots (`roster_spots`: starters plus bench, **not** IL slots; IL slots are `il_slots`), from the user's **league card** (a pasted "FANTASY LEAGUE CARD" or `~/.fantasy-analyst/league.json`), or from the `setup` skill, or by asking.
2. **The user's roster**, IL players marked.
3. **For evaluating a trade**: the players the user would give and get (each in `give` / `get` as a name or `{name, ...}`).
4. **For scoring the other side, or searching offers**: the other team's roster. Without it you can only score the user's side.

Read your roster and the other team's roster in one pass without asking for pasted text: follow `../analyst/reading-a-league.md` (any team's roster page on Yahoo; `view=mRoster` on ESPN). Then, by the first route that works, in this order: a connected league tool (on Yahoo, the plugin's Yahoo connector: `yahoo_roster` with `with_ranks: true` for both teams gives every player's Yahoo rank and % rostered too; `yahoo_league_rosters` lists the team keys; see "Yahoo-linked mode"); Claude in Chrome in the user's own signed-in browser; the built-in browser or computer use (the user signs in themselves if needed); text the user pastes; screenshots; the user typing names. If a route fails, say why in a few words and try the next.

**Rank and percent rostered (for the note on how the deal looks).** Read them in the same pass as the rosters, for every player on **both** rosters, in an evaluation and in a search (every player on the other roster is a search candidate): Yahoo's overall rank and "% Rost" columns, ESPN's `ratings` rank and `ownership.percentOwned` (see `../analyst/reading-a-league.md`). Send them on each player as `rank` and `pct_rostered` (0-100), on the roster, `other_roster`, `give` and `get`. Without them the note falls back on this model's own player values, which agree with the trade numbers and so almost never flag the deal: the note is only useful with the host's figures. Send the league card's `trade_review` as `league.trade_review`. Nothing else in the result depends on them.

Send the league card's `season_end` and `playoffs` (`first_week`, `teams`) as `league.season_end` and `league.playoffs`: the rest-of-season horizon then stops at the fantasy season's last day, not the NBA season's, and counts the playoff weeks in it. Without them the output says it counted to the NBA season end. The card's headline then reads "Rest of season (15 matchups, incl. 3 playoff weeks)".

**Injuries.** Send each player's injury tag and, when the host shows one, his estimated return date as `injury` and `return_date`, on the roster, `other_roster`, `give` and `get`. For a player in the trade tagged OUT with no return date, ask the user once whether they know when he is back (a news report will do) and send it as `return_date`. Without it the trade is scored both ways (`out_no_date`). A `give` or `get` entry takes the injury, status, return date, positions, rank and % rostered the rosters give for him when it leaves them out, so they need not be repeated. Players marked IL count from their return date (with no date: both ways); one the host lists as out for the season stays out. When the side receiving an OUT or IL player has every IL slot taken, `il_full` names him and the first assumption says so ("IL full: you'd need to free a spot"): relay it.

**Before running anything, show the roster(s), the players in the trade and the league settings, and ask the user to confirm.**

Before running, check the trade moves players across: each player the user gives must be on the user's roster, each player they get must not be, and nobody may be on both sides. The script refuses any other trade and names the player (for example "Gui Santos is already on your roster"); tell the user that in plain words and re-read the rosters rather than scoring it. A search leaves out a player listed on both rosters and says so.

## Positions

With `league.slots` (and `positions` on every player of both rosters and on the players you give and get) a trade that would leave a required lineup slot with nobody eligible is flagged with `empty_slots` and is never offered in a search. Without positions the output says the check is off.

## Daily-lock leagues

**Two-week matchup periods** (NBA Cup knockout week, All-Star week): send the league card's `matchup_periods` as `league.matchup_periods`. Each such period then counts as one matchup with all its games and luck scaled for its length, in the rest-of-season numbers and in `next_weeks` (where it is one entry of `horizon_weeks`). When the current period is one of them, say so before the numbers.

When the league sets lineups every day (the league card's `lineup` is `daily`; most Yahoo and ESPN leagues), send `"lineup_lock":"daily"` in `league`. Trades (evaluate and search) are then scored day by day with the same model as the matchup's daily section. In those words when you explain it: **there is no fixed starter/bench line; each day the players placed in the counted slots (the league's starters, positions respected when `league.slots` and positions are given) count, and nobody else does that day.** So a bench player has value on the days a starter ahead of him has no game. The typical opponents are fielded the same way.

- Roster spots matter in this mode: a side left with more players than `roster_spots` drops its lowest-valued player(s), and an open roster spot is valued as a streaming spot: the average of the top 5 free agents with 1.33 times a held player's games. In a 2-for-1 the side receiving two players drops its lowest-valued one; the side giving two gets the open spot, valued that way. Say so when quoting an uneven trade.
- If the data has no day-by-day schedule for the weeks used, a daily league is scored with the weekly model and the assumptions say so: tell the user in one line (it changes what the numbers mean). Otherwise never say which model was used.
- A weekly-lock league (`"lineup_lock":"weekly"`), or one sent without `lineup_lock`, is scored exactly as before: each lineup player's games all week, everyone else sitting.


## A punt the user has stated

Only when the user has **stated** that they punt categories, in this chat or as `strategy.punt` on their league card ("Stated strategy: punt FT%, TO"), send them as `trade.punt`, for example `"punt":["FT%","TO"]` (host names work too). Never suggest a punt, never infer one from weak categories, and never add one the user did not state. If the card's strategy is a punt, say in one line that you are using it ("Using your stated punt of FT% and TO from your league card").

- The script refuses a punt in a points league (there are no categories), a category name it does not know (it names it) and a category the league does not score. Relay the message plainly; do not approximate.
- The overall numbers do not change with a punt. Issue #120: the card's headline (and the search's choice and order of offers) is the punt fit, with the overall change beside it ("Overall, every category").

## Current form

Players in a trade are valued on current form over the rest of the season (last 7, 15 and 30 days and the season; last season only while this season is short). `players_basis` gives, for every player named, the parts used and the games in each. When a player has `role_change` (`from_mpg`, `to_mpg`, `window`), say the minutes change in the answer.

**Few games this season.** Once teams have played 5 games, a player with fewer is valued mostly on last season (`players_basis` confidence `low`, `few_games`). A player the user would get like that carries `low_confidence`, one line each, for example "Kevin Porter Jr.: 1 game this season (13 min, projected 27.7): value is mostly last season's": on the trade (evaluate) or on the offer. Relay it as it is, right after the numbers: it changes how far the number can be trusted. A search never lists such a swap as an offer: it goes to `near_misses` with `reason` `low_confidence` (see below). Send `"include_low_confidence": true` in `trade` only when the user asks to see those swaps as offers.

## Run the analysis

**Evaluate a trade** (any number of players each way):

```bash
echo '{"league":{"teams":14,"roster_spots":13},
  "roster":[{"name":"Jalen Brunson"},{"name":"Andrew Wiggins"}],
  "trade":{"lineup_slots":10,"give":[{"name":"Andrew Wiggins"}],"get":[{"name":"Isaiah Hartenstein"}],
           "other_roster":[{"name":"Isaiah Hartenstein"},{"name":"Some Player"}]}}' \
  | node ../team-check/scripts/analyze.mjs --snapshot https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
```

**Search offers** with another team: send `"search":true` and `other_roster`:

```bash
... "trade":{"lineup_slots":10,"search":true,"top":5,"other_roster":[ ... ]} ...
```

- **Selling (or buying) a named player** (issue #120): "what can I get for Durant?" Send the player in `give` with `search:true` (`"give":["Kevin Durant"]`); every offer then gives him (with several names, at least one of them). `get` works the same way for a player the user wants from that team. Each name must be on that roster, or the script stops and says so.
- **Packages** (issue #120): when the user asks for two-for-one, two-for-two or bigger deals, or a one-player search finds nothing worth it, add `"max_players":2` (or 3). Packages are built from the best few players of each side and every named player, so not every package is tried; say so if asked. When the user gets more players than they give, they will need a roster spot: say they must drop someone (the drop is not chosen for them).
- **With a stated punt** (issue #120) the search chooses and ranks offers by the kept categories, and the card leads with that number, the overall change beside it.

(Use the path of the bundled script that is installed with this plugin: `skills/team-check/scripts/analyze.mjs`.) By default the headline numbers cover **the rest of the regular season**: every week left in the day-by-day NBA schedule (to mid-April), each with its real games (and the daily model in a daily-lock league). `horizon_weeks` (default 2, at most 4) sets the near-term number shown beside it as `next_weeks`. Send `"horizon":"weeks"` only when the user asks about the next few weeks alone; then there is no `next_weeks` and the headline is those weeks. If the download fails, run with `--snapshot ../team-check/data/snapshot.json` and tell the user the data may be out of date. If the script cannot run, say the analysis is unavailable and do not estimate.

## Show the trade card (where the chat app can draw it)

**When the chat app can draw visuals, always add** `--trade-card-html card.html` to the command above, whether or not the user asked for a visual: the script still prints the JSON, and also writes the trade card, a self-contained HTML fragment, to that file. Roto trades have a card too (below).

- **When the chat app can draw inline visuals or artifacts** (Claude.ai, the Claude desktop app): show the fragment from the file **exactly as written**, first, then give the usual text answer below it. Do not edit it, restyle it or retype any number in it: every number on the card comes from the engine (`trade.card` in the JSON holds the same numbers).
- **Everywhere else** (Claude Code in a terminal, ChatGPT, or when the file cannot be read or shown): skip the card and give the text answer only. The text answer is always complete on its own.

What it shows, for one trade: "You give" and "You get" with the league format (`9 categories`, the count of a custom list or `points`, with `daily lineups` in a daily-lock league); in a daily-lock league, one line naming who the roster-size rule drops or how many open spots it fills with replacement-level players (`roster_rule`); the change in the user's week win chance over the rest of the season, signed, with before → after, and beside it the same for the next weeks (`next_weeks`) and, only when the user stated a punt, the punt fit labelled "your stated punt"; the other team's change when their roster was given; one bar per category in the league's order, diverging from the centre (right and green: the category's win chance goes up; left and red: it goes down) with its signed change, or in a points league the change in expected week points and in the margin against typical teams; and only the notes that change what a number means (players left out, an unfinished schedule, a required slot left empty, and the note that the deal may look lopsided to the league). For a search: at most five offers in the engine's order, each "give → get" with its rest-of-season and next-weeks change, and a note line for each offer that may look lopsided to the league. A player in the trade tagged OUT with no return date: the headline says the return it assumes (next week), and the out-a-month change sits beside it (in a search, beside each offer that moves him).

In a roto league the card shows, for the trade with the named partner: "You give" and "You get"; the change in the user's expected final roto points, signed, with before → after; the expected place out of the league's teams, before → after (green when it moves toward first); the chance to finish first and in the top few, before → after; the partner's change in expected roto points; with a stated punt, the punt fit in roto points; and one bar per category in the league's order, diverging from the centre, with the change in expected roto points in that category. With a player OUT and no return date, the headline names the return it assumes and the out-a-month change sits beside it.

## Read the result

Look at the `trade` object:

- `horizon`: `rest_of_season` (the headline covers every week in `weeks_used`, to the end of the regular season) or `next_weeks` (the data had no day-by-day schedule to the end of the season, or `horizon` "weeks" was sent; the assumptions say which).
- `you`: `before_week_win_pct`, `after_week_win_pct`, `delta_points` (the change in your average week win chance over `weeks_used`, in percentage points) and `categories_delta_points` (the change in each category's win chance; for a custom category list these are the league's own categories). In a points league there are no categories: `categories_delta_points` is absent and `expected_week_points_delta` gives the change in your expected fantasy points for the week instead. A `delta_points` under about 1 is not a meaningful change: say "no real change".
- `you.punt_fit` (only when a punt was sent): `punted`, `before_week_win_pct`, `after_week_win_pct` and `delta_points` with the punted categories counted as lost every week, and `categories_delta_points` for the categories not punted only. The other side has no punt fit (their strategy is unknown).
- `other_team`: the same for the other side, when their roster was given.
- `roster_rule` (daily-lock leagues, on `you` or `other_team`, only when the trade changes it): `dropped` (players the side leaves off for being past the roster spots) and `filled` (open spots, each valued as a streaming spot). Say it when quoting an uneven trade: it changes what the number means.
- `on_return` (daily-lock leagues, on `you`): injured-list players back during the horizon (`back`) and who then sits (`sit`, lowest-valued first). Until each return day the bench and any open spot play. `filled` counts those players, so a spot they take back is not an open spot. Say the card's line "When X and Y return: 1 over, Z sits." when quoting an uneven trade.
- `next_weeks` (with the rest-of-season headline): `weeks_used`, `you` and `other_team` for the next `horizon_weeks` only. Each search offer has its own `next_weeks` too.
- `offers` (search mode): swaps (a package's players joined with " + " in `give` / `get`) that raise your week win chance (over the headline horizon) by at least 1 point (each-category: 0.02 categories a week; smaller is no real change and is never offered), and either do not lower theirs or lower it by less than they raise yours (at most 2 points; each-category 0.05 categories a week), best for the user first by the numbers shown, each with both sides' numbers. When an offer lowers theirs, say so beside it, as the card does ("costs them −0.04 a week"). Every offer listed was re-checked at full length; one that does not hold up is left out.
- `explain` (search mode): one sentence on how many swaps were scored and why the list holds as many offers as it does. When fewer offers came back than `top`, say it in one line.
- `near_misses` (search mode): never offers. Those with `reason` `low_confidence` help both sides but bring the user a player with few games this season; `low_confidence` says why. Mention each in one line after the offers ("Not offered: X for Y, who has 1 game this season (13 min): his value is mostly last season's"), so the user knows the swap exists and why it is not an offer. The others (only when the list is short, no `reason`) help you but lower the other team's week win chance as much or more, by up to 2 points (each-category: 0.05 categories a week): the card lists each as "Near-miss, not offered: X → Y (you +0.02, them −0.05 a week)"; mention them after the offers, labelled as near-misses.
- `out_no_date`: players in the trade tagged OUT with no return date. The headline numbers assume them back next week (`back_next_week`); `if_out_a_month` (in a search, each offer's own `if_out_a_month`) is the same trade with them back on `out_a_month`. Quote both, each with its return: "Back Dec 7: +3; out a month (back Dec 31): -1".
- `veto_note` (on the trade, or on a search offer; roto: on `trade`): present only when the two sides look lopsided by the host's rank and percent rostered (or, without host ranks, the engine's own player value rank, which the note says). `text` is one plain sentence to relay as it is. `you_give` and `you_get` are the players compared (in a two-for-one or larger trade, the best player on each side). It is a note about how the deal may look to other managers, not a measured veto chance and not a finding about the trade: it never changes a number, and search offers keep their order whether or not they carry it. With `league.trade_review` `none` there is no note; without it, the note is a general caution.
- `games_source`: `schedule` means real game counts; `assumed` means an average week for everyone, so say the numbers are rougher.
- `schedule_incomplete`: true means a week still has NBA games with a team to be announced, so some game counts may be low. Say so first, before any number (see below).
- `names`: on any `ambiguous` or `not_found` player, **stop and ask before showing any result**: one short question, then wait for the answer. `ambiguous`: name every player in `candidates` ("JB: Jalen Brunson or Jaylen Brown?"). `not_found`: offer the names in `closest` ("Did you mean Jalen Brunson?"). Never pick one yourself; rerun with the player the user names. Nicknames and initials (JJJ, SGA, KAT, CP3, Melo...) can be passed as typed. A trade involving someone the user does not have is rejected.
- `unresolved` (evaluate, and on a roto `trade`): give or get names that matched no single player. The trade is **not scored**: there is no `you`, `other_team` or headline, and the card only asks "Can't score this trade yet: which player is "Kevin Durrant"? (Kevin Durant, …)". Ask that one question with the `candidates` and wait; never pick one yourself or score the trade without him. Rerun with the player the user names.
- `warnings`: players left out of the numbers (name not found or ambiguous). Say these first, before any result, and ask which player was meant. Hosts' short names ("M. Johnson Jr. (DAL, PF)") are accepted as typed; pass the team and position when the host shows them.
- `assumptions`: Do not recite these in the answer (no method notes, simulation counts, data sources or dates). Relay only one that changes what a number means: a player left out, a schedule not final, an estimated live score, a league setting the model does not count.

## How to talk about it

**One rule: say only what changes what the user should do, or how much to trust a specific number.** Everything else stays in the JSON.

- **Short words.** Lead with the number; no sentence where a label works. No note that does not change a decision: no "costs nothing", no disclaimers, no method text. Dates as "Sat Dec 12"; instructions as verbs ("Do after Sat Dec 12's games", "Add", "Drop").
- **Old data first.** When the result has `stale_data`, the first line is "Data is N days old." (N = `stale_data.days_old`). When `snapshot.source` is `bundled`, say "Offline copy of the data, from Nov 23." (the date of `snapshot.generated_at`). The cards show the same lines.
- **Each-category leagues: category wins.** A category's change is whole points of its weekly win chance: "REB +5%" (points, not a relative change; 0 is left out). A total is category wins over the horizon: the change a week times the matchups it covers (a two-week period is one matchup), "+1.6 category wins (rest of season, 18 matchups)", "+0.1 category wins this matchup". Never "categories a week" for a single category.
- **Order and length**: the card; then one line on what the trade does to the user's week win chance over the rest of the season, with the next two weeks beside it ("Rest of season 52% → 55% (+3); next two weeks -2"); the categories that gain and lose, in words with signed points; the other team's change when known (helps both, one side, or neither: a measured fact, not a verdict); at most 2-3 notes. When the season and the next two weeks point different ways, say both and let the user decide.
- **Schedule not final: first.** When `schedule_incomplete` is true, the first line, before any number, is: "Some games still TBD: game counts may be low." A two-week matchup period goes right after it, in one line.
- **Categories: percentages or signed points only**, never a column or tag of words beside them ("Yours", "Likely lost", "Toss-up"); the card shows the bars.
- **Notes that may apply** (one short line each): names not found or ambiguous (ask which player); the roster-size rule in an uneven trade (`roster_rule`: who is dropped, or "Open roster spot: valued as a streaming spot."); a required slot left empty (`empty_slots`); the `veto_note` text, as it is, after the numbers (never turned into advice to change the deal); an OUT player with no return date (`out_no_date`: both numbers, each with the return it assumes); a player with few games this season (`low_confidence`, as it is); a swap held out for that reason (`near_misses` with `reason` `low_confidence`); a short search list (`explain`); a minutes change (`role_change`); an assumed schedule; a stale data file.
- **Punt fit, when a punt was sent: lead with it, the overall number right after, never one without the other** (issue #120). "With your stated punt, 31% → 38% (+7); overall 52% → 55% (+3)." Call it "your stated punt". If the two point different ways, say both and let the user decide.
- **Do not add advice of your own**: no "you should accept", no guesses about what the other owner wants, no suggestions that were not in the result. Something not measured (giving up a category): say in one line it was not measured.
- **Never say**: "not a prediction", "measured, not certain", "you make the moves yourself", "read-only", "entertainment, not betting advice"; which model, simulation counts, luck, seeds, data sources or dates, run-to-run differences, or your own observations about the run. Read-only is a rule you follow, not something you announce.

## Each-category leagues (`format: h2h_each_category`)

Send `league.format` (and `tie_value` when it is not 0.5). The trade is scored by the change in **expected categories won** a week: `you.before_expected_categories`, `after_expected_categories`, `delta_categories` (a week; quote it as category wins over the horizon, the change times its matchups: "+1.6 category wins (rest of season, 18 matchups)", with "3.33 → 3.42 categories a week" beside it) and `categories_delta` (each category's change: quote it as whole points of win chance, "REB +5%", adding up to the change a week ×100); with a stated punt (issue #98), `you.each_punt_fit` gives `before_expected_categories`, `after_expected_categories` and `delta_categories` over the `kept` categories only (the punted ones left out; issue #120: it chooses and ranks search offers), and the card leads with it: the headline, the out-a-month figure and the category bars count the kept categories, "Overall, every category" sits beside the headline (each offer: "· overall +0.17"), and one note line says so. Say both, punt fit first; the other team's side and `next_weeks` carry the same fields. A search lists swaps that raise your expected categories won by at least 0.02 a week and lower theirs not at all, or by less than they raise yours (at most 0.05); near-misses cost them as much or more. Never quote the week win chance in these leagues. A `delta_categories` under about 0.03 is no real change.

## Points leagues

For a head-to-head points league, give `league.scoring` instead of `league.categories`: the stat names exactly as the host's scoring page shows them, each with its weight (negative for a penalty), for example `{"Points":1,"Rebounds":1.2,"Assists":1.5,"Steals":3,"Blocks":3,"Turnovers":-1,"Field goals made":0.5,"Field goals attempted":-0.5}`. Read the league's scoring settings page for these; do not guess. Never send both. The script stops and names any stat it does not track, and refuses a weight on a percentage or ratio (weight the made and attempted counts instead).
- The result has `custom_categories: true` and a `points` block: the weights and where the user's expected week points sit among typical teams (a percentile, and a band that is data only: never say the band word). There is no per-category ranking. State `percentile_basis` (benchmark, counted set, IL players left out) before quoting the percentile.
- `matchup` gives `week_win_pct`, `week_tie_pct`, `week_loss_pct` and `expected_points` (you, opponent, margin). Say all three chances.
- A week already under way needs `so_far` with `you.points`, `opponent.points` and `games_left` per team (as in a category league).
- Technical fouls, flagrant fouls, ejections and quad-doubles are not tracked: put them in `league.scoring` anyway and the script leaves them out and says `NOT SCORED` in `assumptions`. Tell the user.
- Games caps and minimum-games rules are not modelled; say so if the league has one.

## Roto leagues

In a roto league (`league.format: "roto"`, standings and every roster as in the `team-check` skill) give `trade.partner` (the other team's name exactly as in `league.standings`), `trade.give` and `trade.get`. The output `trade` has `you` and `partner_side`, each with `before`, `after` (expected roto points, expected place, first and top chances), the changes in them, and for you `categories_delta`. Both rosters change; all other teams hold their rosters. Report the numbers for both sides without judging the trade yourself. Trade search is not available in roto. A player OUT with no return date: `trade.out_no_date` as above, in roto points; quote both, each with its return.

With a stated punt (`trade.punt`), `you.punt_fit` gives `expected_points_before`, `expected_points_after` and `delta_expected_points` with the punted categories left out of the user's roto total, and `categories_delta` for the other categories. Places and finish chances are not recomputed for it: say the punt fit in roto points only, after the overall numbers.
