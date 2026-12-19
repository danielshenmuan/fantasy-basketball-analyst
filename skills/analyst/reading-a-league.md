# Reading a league automatically (shared by every fantasy basketball skill)

Goal: after the user names a league, read **everything the question needs in one pass, without asking them to paste anything**: league settings, their roster, this week's opponent and the opponent's roster, the stats banked so far this week, and the free-agent list. Ask the user only when every route below has failed for that item.

Read-only, always: never ask for or type a password, never click add, drop, trade, propose, accept, lineup or any save button. If a page needs a login, ask the user to sign in themselves in that window, then carry on.

Say in **one line** which route you are using, once the Needs Node check below has passed. If a route fails, say why in a few words and try the next. Missing Node is the exception: it ends the run (below).

## Needs Node (check this first)

In Claude Code the plugin's Yahoo connector and its calculator (`analyze.mjs`) both run on Node.js 18 or newer, which Claude Code's own installer does not include (issue #205). Without it the `yahoo_*` tools never appear and every calculation fails. Never fall back silently:

- When the `yahoo_*` tools are not in the session and you can run commands, run `node --version` once, **before any route below and before any question to the user** (which site, which league). This is step 0 of every run, on every host: the calculator needs Node even when the league is read from pages or pasted text.
- If it fails (`node: command not found`, "not recognized") or prints a version below 18, tell the user in one line and stop there, because no number can be worked out without it. That line is the whole reply: no route line before it, no question after it, and do not go on to the other routes, since none of them can work out a number without Node: "This plugin needs Node.js 18 or newer for Yahoo sign-in and its calculations, and this computer doesn't have it. Install the LTS version from https://nodejs.org, then restart Claude Code." Answer once they say it is installed.
- If Node is there but the tools are still missing, say in one line that the plugin's Yahoo connector didn't start and that `/mcp` in Claude Code shows why, then carry on with the Yahoo pages below.
- The same Node line applies when `analyze.mjs` fails because `node` is not found, on any host.

## Fallback ladder (same order for every item)

Start only after the Needs Node check above.

1. A connected league tool (an MCP connector or plugin for that host), if this session has one. For Yahoo this is the plugin's own **Yahoo connector** (the `yahoo_*` tools; see "Yahoo-linked mode" below).
2. **Claude in Chrome** (the user's own signed-in browser). Load its tools in one ToolSearch call first, open a new tab, and read with `get_page_text` or `javascript_tool`.
3. **The built-in browser** (the in-app pane, or computer use). Same recipes; `get_page_text` reads a page without screenshots.
4. Text the user pastes (ask them to open the page, select all, copy, paste).
5. Screenshots.
6. Typing it out, one question at a time.

Read what you need **in parallel where you can** (settings, roster, matchup, free agents are independent pages). Do not read pages the question does not need: a team check needs settings and roster only.

## What each skill needs

| Item | setup | team-check | matchup | waiver | trade |
|---|---|---|---|---|---|
| League settings (or the saved card) | yes | card | card | card | card |
| Your roster | yes | yes | yes | yes | yes |
| This week's opponent and their roster | no | no | yes | no | for a trade partner |
| Banked stats so far this week | no | no | mid-week | no | no |
| Free-agent lists, sorted by the deciding categories (below) | no | no | streaming | yes | no |
| Every team's roster (below, "All rosters") | no | yes (rank in the league) | no | no | for a search across the league |

A saved league card replaces the settings read. Re-read settings only in `setup`, or if the user says the league changed.

## Yahoo-linked mode (the Yahoo connector, first route for Yahoo)

The plugin ships a Yahoo connector: read-only tools named `yahoo_*` that read the user's leagues live through the Yahoo Fantasy API with the user's own Yahoo sign-in. When those tools are in the session, use them **before** any Yahoo page. Everything they return is already in the shapes the requests below take.

**Start:** call `yahoo_connection`. It says which sign-in route the connector uses and whether the user is signed in.
- Route `none`: go straight to the Yahoo pages below; do not mention keys unless the user asks.
- Not signed in: call `yahoo_sign_in` and give the user its link and `tell_user` line in one sentence. When it returns `connects_by_itself: true` (Claude runs on the user's own computer), call `yahoo_finish_sign_in` with no code right away: it waits up to 2 minutes for the page to hand the sign-in back by itself (ANA-152). If it comes back `waiting`, or the user pastes a code, call `yahoo_finish_sign_in` with that code. Without the user's own Yahoo app (the usual case) the link goes through the League History site, which swaps the code for the user's sign-in and keeps nothing. This is once per computer; the sign-in stays in `~/.fantasy-analyst`, private to the user. Never ask for a Yahoo password.
- Signed in: `yahoo_my_teams` lists their NBA teams with `league_key` and `team_key`. Pick the one the user named (the league card's `league_key` and `team_key` when it has them); ask only when it is unclear. Read every `notes` line the tools return and pass on the ones that change an answer. Yahoo gives every league a new key each season: when the card's `league_key` is not in `yahoo_my_teams` (or a call on it fails), match the league by name there, use its new keys and update the card.

**What to call for each item** (about 1 call a second; a team check is about 5 calls, a matchup 2):

| Item | Tool | Goes into the request as |
|---|---|---|
| League settings | `yahoo_league` with the league key and your `team_key` (two-week periods then come from this league's own schedule) | `league` (as returned: teams, roster_spots, slots, il_slots, format, categories or scoring, matchup_periods, season_end, playoffs, trade_review, lineup_lock), plus the card fields in `card` |
| Your roster (today in US Eastern time, or a date) | `yahoo_roster` with your `team_key` | `roster` (positions, IL slot as `"status":"IL"`, injury tag, Yahoo status words, news flag) |
| Every other team's roster | `yahoo_league_rosters` | `league_rosters` (team check rank), and its `teams` list for a trade partner's `team_key` |
| A trade partner's roster with rank and % rostered | `yahoo_roster` with `with_ranks: true`, for both teams | `trade.other_roster` and `roster` (`rank`, `pct_rostered` already on each player) |
| The whole team check (issue #172) | `yahoo_team_check` | Reads the settings, every roster (and in roto the standings' totals) itself and runs the calculator: use it for any team check; nothing is retyped by the model. Returns `analysis` (trimmed), `notes`, `read`, and with `cards: true` `cards_html` |
| The whole matchup analysis (issue #168) | `yahoo_analyze_matchup` | Reads both teams, every day's set lineup, the live score and games left itself and runs the calculator: use it for any matchup question; nothing is retyped by the model. Returns `analysis`, `games`, `notes`, `read`, and with `cards: true` `cards_html` |
| The whole waiver check (issue #173) | `yahoo_analyze_waiver` | Reads your roster, the matchup, the adds left and the free-agent lists itself and runs the calculator: use it for any pickup or drop question; nothing is retyped by the model. Returns `waiver`, `category_status`, `notes`, `read`, and with `cards: true` `cards_html` |
| The whole trade analysis (issue #174) | `yahoo_analyze_trade` | Reads every roster (positions, IL, injury tags), Yahoo's rank and % rostered for both sides and, in roto, the standings; finds the other team from the `get` players (or `partner`); runs the calculator. Use it for any trade question (evaluate or `search`); nothing is retyped by the model. Returns `partner`, `analysis.trade`, `notes`, `read`, and with `cards: true` `cards_html.trade` |
| Games played and per-game numbers in the matchup (issue #159) | `yahoo_matchup` with `games_played: true` | answer text: quote `games` as given, never estimate or rebuild from game logs |
| This week's opponent and the live score | `yahoo_matchup` | `matchup.opponent`, `opponent_name`, `week_start`, `period_end`, and `so_far.you` / `so_far.opponent`. Add `games_left` from `skills/matchup/scripts/games-left.mjs` as usual. On a game day with stats already in, also `so_far_before_today`: see "Games being played now" below |
| Free-agent lists by category | `yahoo_free_agents` with `sorts` (the in-play and swing categories by the league's names, plus `"yahoo_rank"` as the fallback list) and `window` (`last7` = the 7 days through yesterday, `last30` = the 30 days through yesterday, or `season`; checked live, issue #142); `free_agents_only: true` for streaming | `waiver.candidate_lists` or `matchup.daily.stream.candidate_lists`, as returned |
| One player: status, rank, % rostered, who has him | `yahoo_players` | answer text, or `rank` / `pct_rostered` |
| Standings (and roto totals) | `yahoo_standings` | outlook `standings` and `record`; roto `league.standings` from `roto_totals` (add each team's roster and mark yours `me: true`) |
| The whole outlook, run in code | `yahoo_analyze_outlook` | nothing: it reads everything and runs the calculator itself (issue #175); pass only `move` by names and `return_dates` |
| Outlook reads, for a request built by hand | `yahoo_outlook` | `league`, and `outlook` (record, standings, remaining matchups with opponent rosters, playoffs); add `outlook.so_far` from `yahoo_matchup` |
| Status alerts for your players | `yahoo_status_changes` | answer text (see below) |

What the API does **not** give, and where it still comes from:
- **Expected return dates and news text.** Yahoo's API has only a news flag (`news_flag: true`) and the status. For a player tagged OUT, read the return date from his Yahoo player page in the browser (the route below) or ask the user, as before; without one the engine assumes him back next week and also scores him out a month.
- **League-specific % rostered.** `pct_rostered` is Yahoo-wide. Who is free in *this* league is exact (the free-agent tools list only available players; `on_waivers` marks players on waivers).
- **Lower-is-better categories (TO, PF)** get no free-agent list: sorted by fewest, Yahoo's list is players who have not played (checked live). The other category lists and the `yahoo_rank` list cover them; the tool says so in `notes`.
- **IL+ rules** were not read: ask which statuses IL+ takes if it matters.
- **A/T leagues:** Yahoo's live score has the ratio, not turnovers; the connector works turnovers out from assists and A/T (off by 1 at most) and says so in `notes`.
- **An empty roster** (a league not drafted yet, or inactive) comes back with a note: say so and stop for that league.
- **Yahoo's injury status beats the IL slot.** A player in an IL slot whom Yahoo lists healthy is sent as active, marked `il_slot_but_healthy`, and `yahoo_roster` adds a note naming him (issue #147). When the team check then says the roster is over ("drop 1"), give that note as the reason: he counts as active until he is moved back or someone is dropped.
- **"Today" is US Eastern.** Yahoo's own day turns over on Pacific time, so roster reads send today's Eastern date (issue #141); a past season's league falls back to Yahoo's own day.
- **Games being played now** (issue #140). Yahoo's live score includes games in progress. When today already has stats, `yahoo_matchup` adds `so_far_before_today`. Run games-left.mjs from today: if its `today.state` is `final`, send `so_far` and count games from tomorrow instead; otherwise send `so_far_before_today` with games counted from today. Either way no game is counted twice or missed.
- **Status codes:** O is OUT, INJ is the injured list; Q, GTD, DTD and any code Yahoo adds later count as questionable (a game-time decision).

If any `yahoo_*` call fails (Yahoo down, sign-in expired, access ended), say so in a few words and continue with the Yahoo pages below for that item. Do not retry more than once.

**Status alerts.** When the user asks "any news on my players?", "who's hurt?" or wants a check-in, call `yahoo_status_changes` with their `team_key`. It returns what changed since the last check (a new status such as O or GTD, back to healthy, a new Yahoo news flag, players added or gone); the first call only records. Report changes in one line each, then offer the matchup or waiver check that the change calls for. It keeps only the user's own players' status codes on their computer, for at most 30 days.

**Yahoo data rules (Yahoo's API agreement).** These apply to every answer that uses the connector:
- Show Yahoo data only in this chat, to this user. Never put Yahoo numbers in social posts or public files.
- Do not save Yahoo data: no rosters, lists or answers written to files, memory or the league card (the card keeps only the league key, team key and the user's stated choices; settings are read live with `yahoo_league`). An answer that quotes Yahoo data is not kept past 30 days.
- No full-league stat dumps: show the user's own team, their matchup and short lists, never every player's stat line in a league.
- Never use Yahoo data to tune or test rankings, weights or backtests.
- End every answer that used the connector with one line: "Fantasy data provided by Yahoo Fantasy." (the tools return it as `attribution`).

## Yahoo (basketball.fantasysports.yahoo.com/nba/<league-id>/...)

The page route: use it when the Yahoo connector is not in the session, is not set up, or a call fails, and only after the Needs Node check at the top of this file has passed.

Ask for the league name or URL only if the card does not give the id. With the user signed in, open these in Chrome or the built-in browser and read the page text:

- **Settings:** `/nba/<league-id>/settings`. Scoring type ("Head-to-Head - Categories": `format` `h2h_each_category`; "Head-to-Head - One Win": `h2h_one_win`; "Head-to-Head - Points": `points`; "Rotisserie": `roto`), the category list (copy names exactly), roster positions (starters, bench, IL), weekly add limit, waiver type, trade deadline, trade review ("League Votes", "Commissioner" or "None": save as `trade_review` `league_vote`, `commissioner` or `none`), playoffs, tie-break. A points league lists a stat weight for each stat.
- **Your roster:** `/nba/<league-id>/<your-team-id>`. The league home page links to your team. IL players are in the IL slots.
- **This week's matchup and opponent:** `/nba/<league-id>/matchup`. It names the opponent and shows each category side by side with the stats banked so far. For percentage categories read the made and attempted numbers (for example 48/114) when the page shows them; Yahoo's matchup page shows only FG% and FT%: read those and pass them as `fg_pct` and `ft_pct`; the matchup then labels the live score estimated and gives the measured error (see the matchup skill).
- **Opponent roster:** the opponent's team link on the matchup page, `/nba/<league-id>/<opponent-team-id>`.
- **Matchup period dates:** the week header on the matchup page gives the date range (for example "Week 7: Nov 30 - Dec 13"). A range longer than 7 days is a two-week period (NBA Cup knockout or All-Star week): pass its last day as `matchup.period_end` (see the matchup skill).
- **Free agents:** `/nba/<league-id>/players?status=A` (Available; `status=FA` for free agents only, which streaming needs). Read one list per sort (see "The free-agent pool" below): `&stat1=S_L7` (last 7 days) or `&stat1=S_L14` (last 14 days; Yahoo has no 15-day view), then `&sort=<stat id>&sdir=1` to sort by that stat, highest first. NBA stat ids: PTS `12`, REB `15`, AST `16`, STL `17`, BLK `18`, 3PTM `10`, TO `19`, FG% `5`, FT% `8`. The fallback list is sorted by percent rostered (`&sort=R_PO&sdir=1`). These parameters were not verified here: after loading, check the column the list is sorted by; if the page ignored the parameter, click that column's header instead. Read the first page (25 names) of each list; that is enough.
- **Trade partner roster:** any team's page, the same way.
- **Rank and percent rostered (trades only):** for any trade, evaluate or search, read them for every player on both rosters (yours and the trade partner's) while reading the rosters. Each team page shows the overall rank and "% Rost" columns (use the current-season rank view when there is a choice; if the default stats view hides them, switch the page's stats view to the one that shows rank and % rostered, a choice this recipe did not verify). Send them as `rank` and `pct_rostered` on each player; they feed only the note on how the deal may look to the league, which without them falls back on the engine's own values and rarely fires. Leave them out only if the page does not show them.

Yahoo shows the week's day-by-day totals on the matchup page; use the weekly totals row.

### All rosters (team check rank, trade search across the league, outlook opponents; issue #99)

First route, in the user's signed-in browser on any page of the league (same origin, the user's own session, read-only): one page script fetches every team page in parallel and reads the player links. Set `TEAMS` from the settings and `LEAGUE_ID` from the URL:

```js
await Promise.all(Array.from({length: TEAMS}, (_, i) =>
  fetch(`/nba/${LEAGUE_ID}/${i + 1}`).then(r => r.text()).then(h => {
    const d = new DOMParser().parseFromString(h, 'text/html');
    return { team: i + 1, players: [...d.querySelectorAll('a.name')].map(a => a.textContent.trim()) };
  })))
```

Tested on a 14-team league: all rosters in under a second, 14 to 17 players each including IL. Positions, injury tags and IL/BN slots are on the same rows: mark IL-slot players `"status":"IL"`, with the injury tag as `injury` and, where the host shows an estimated return (the player note or news blurb), `return_date` (YYYY-MM-DD), on every roster read, the user's included (issue #117: the league rank counts injured players from that day; with no date they are assumed back next week). Fallback: open each team page in turn. When the rosters were read with their injury tags like this, add `"host_status": true` to the request: the league's own status then wins and ESPN's nightly report only adds return dates (ANA-206). Read once per session and reuse the rosters for team check, trade search and outlook. Send them to the team check as `league_rosters`: `[{"team":"<team name>","roster":[{"name":"..."},{"name":"...","status":"IL","injury":"OUT","return_date":"2026-12-20"}]}, ...]`, every team except the user's. Never put the league's or teams' names anywhere but the request.

## ESPN (fantasy.espn.com/basketball)

ESPN's page is a script app, so the rendered text is poor. Its own data endpoints are JSON and work from the user's signed-in browser session. Run the requests **from a tab already on fantasy.espn.com** (Chrome or built-in browser, `javascript_tool`), with `credentials: "include"`, so the user's own login cookies go along. Never copy cookies out or ask the user for them.

Base URL (the league id is in the league page URL as `leagueId=`; the year is the season's end year, for example 2027 for 2026-27):

```
https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/<year>/segments/0/leagues/<id>?view=mSettings
```

Add several views in one call with repeated `view=` parameters. Example:

```js
const base = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/12345";
const get = (q, h) => fetch(base + q, {credentials: "include", headers: h}).then(r => r.json());
const settings = await get("?view=mSettings&view=mTeam&view=mStatus");
const roster   = await get("?view=mRoster");
const matchups = await get("?view=mMatchup&view=mMatchupScore");
```

A 401/403 means the user is not signed in (or the league is private to another account): ask them to sign in on that tab, then retry. A page of login HTML instead of JSON means the same.

**Settings (`view=mSettings`)**
- `settings.name`, `settings.size` (teams), `status.currentMatchupPeriod` (the current week; needs `view=mStatus`).
- `settings.scoringSettings.scoringType`: `H2H_CATEGORY` (`format` `h2h_each_category`), `H2H_MOST_CATEGORIES` (`h2h_one_win`), `H2H_POINTS` (`points`) or a roto type (`roto`). Roto: use the Roto section below (standings and every roster).
- `settings.scoringSettings.scoringItems`: one item per scored stat, `{statId, points, isReverseItem, ...}`. Map the stat ids to the host names the engine knows:

| statId | stat | statId | stat |
|---|---|---|---|
| 0 | Points | 13 | Field goals made |
| 1 | Blocks | 14 | Field goals attempted |
| 2 | Steals | 15 | Free throws made |
| 3 | Assists | 16 | Free throws attempted |
| 4 | Offensive rebounds | 17 | 3-pointers made |
| 5 | Defensive rebounds | 18 | 3-pointers attempted |
| 6 | Rebounds | 37 | Double-doubles |
| 7 | Ejections | 38 | Triple-doubles |
| 8 | Flagrant fouls | 39 | Quadruple-doubles |
| 9 | Personal fouls | 10 | Technical fouls |
| 11 | Turnovers | | |

Percentages and a few others (field goal %, free throw %, 3-point %, minutes, assist-to-turnover) have their own ids that were not verified here: if an id is not in the table, **do not guess**; read the league's scoring page text for the name, or ask. Never invent a mapping.

- **Category league** (`H2H_CATEGORY` or `H2H_MOST_CATEGORIES`): the scored items are the categories. Put their names in `league.categories` in the order ESPN lists them. `isReverseItem: true` means lower is better (turnovers); the engine already knows turnovers and personal fouls are reverse categories.
- **Points league** (`H2H_POINTS`): each item's `points` is the weight. Put them in `league.scoring`, for example `{"Points":1,"Rebounds":1.2,"Assists":1.5,"Turnovers":-1}`. Items with `pointsOverrides` for specific lineup slots are rare; if any exist, say the weights are approximate. Ejections, flagrant fouls, technical fouls and quadruple-doubles are not tracked: keep them in `league.scoring`; the script marks them `NOT SCORED` and you tell the user.
- Roster size: `settings.rosterSettings.lineupSlotCounts` maps a lineup slot id to a count. Starters are the slots that are not the bench or the injured reserve; check the sum against what the league's settings page says before trusting it, because the bench and IR ids were not verified here.
- Also read `settings.scheduleSettings` (matchup length, playoff teams and weeks), `settings.acquisitionSettings.acquisitionLimit` (weekly adds), `settings.tradeSettings.deadlineDate`, and the trade review from the league's settings page text ("Trade Review" or the veto votes setting): save `trade_review` as `league_vote`, `commissioner` or `none`. The `tradeSettings` field names for it were not verified here: read the page text, or ask.

**Your roster and any team's roster (`view=mRoster`)**
- `teams[]` has one team per entry; `teams[i].roster.entries[]` are its players. Name: `playerPoolEntry.player.fullName`; injury: `playerPoolEntry.player.injuryStatus`; slot: `lineupSlotId`.
- Find the user's team: `settings` with `view=mTeam` lists each team's `id`, name and `primaryOwner`; the user's is the one whose owner matches the signed-in user (compare with the team name the user gave, or ask which team is theirs if it is unclear).
- For any trade, evaluate or search, read percent rostered and the overall rank for every player of both teams (yours and the trade partner's) from the same `view=mRoster` response: percent rostered is `playerPoolEntry.player.ownership.percentOwned` and the overall rank is in `playerPoolEntry.ratings` (the season entry's `totalRanking`). Send them as `pct_rostered` and `rank`. These fields were not verified here: if they are missing or look wrong, leave them out (the trade note then uses the engine's own player value rank, which agrees with the trade numbers and rarely fires).
- A player in the injured-reserve lineup slot is IL. If you cannot tell which slot id is IR, use `injuryStatus` as a hint only and ask the user which players are in their IL slots.

**This week's opponent and banked stats (`view=mMatchup&view=mMatchupScore`)**
- `schedule[]` holds every matchup. Take the entries with `matchupPeriodId === status.currentMatchupPeriod` where `home.teamId` or `away.teamId` is the user's team id. The other side is the opponent; fetch its roster from `view=mRoster`.
- Banked stats: `home.cumulativeScore.scoreByStat` and `away.cumulativeScore.scoreByStat`, keyed by statId (use the table above), each `{score, result}`. In a points league `home.totalPoints` and `away.totalPoints` are the banked points.
- `scoreByStat` holds the scored categories only, and for a percentage category it holds the percentage. The engine needs made and attempted numbers for percentages (`fgm`, `fga`, `ftm`, `fta`): when the response does not give them, read them from the league's matchup page text, or from `view=mBoxscore` if it carries them for the week, and if neither does, pass the percentages as `fg_pct` and `ft_pct`: the result is labelled `estimated`, with the measured error. If even the percentages are missing the result is `fresh-week` (the whole week from 0-0); say so.
- For a future week use that week's `matchupPeriodId` and set `week_start` to its Monday.
- A matchup period that spans more than one scoring week (`settings.scheduleSettings.matchupPeriods` lists the scoring periods in each matchup period; more than 7 is a two-week period, the NBA Cup knockout or All-Star week): pass its first Monday as `week_start` and its last day as `matchup.period_end`.

**Free agents (`view=kona_player_info`)**
This one needs a filter header. Fetch from the same signed-in tab, once, a wide list (streaming: `["FREEAGENT"]` only, since a player on waivers cannot play the same day), then sort it yourself by each deciding category's stat over the last 7 or 15 days:

```js
const filter = {players: {filterStatus: {value: ["FREEAGENT","WAIVERS"]}, limit: 250,
                sortPercOwned: {sortPriority: 1, sortAsc: false}}};
const fa = await get("?view=kona_player_info", {"x-fantasy-filter": JSON.stringify(filter)});
// statSplitTypeId 1 = last 7 days, 2 = last 15, 0 = season; averageStats keyed by statId (table above)
const recent = (p, split, statId) => p.player.stats?.find(s => s.statSplitTypeId === split && s.seasonId === 2027)?.averageStats?.[statId] ?? 0;
const byStat = (statId, split = 2, asc = false) => [...fa.players].sort((a, b) => (asc ? 1 : -1) * (recent(a, split, statId) - recent(b, split, statId)));
// e.g. assists, last 15 days: byStat(3).slice(0, 20).map(p => p.player.fullName); turnovers (lower is better): byStat(11, 2, true)
```

The list as returned is sorted by percent rostered: its top few are the fallback list. `statSplitTypeId` values and the percentage stat ids were not verified here: if `stats` is missing or a split looks wrong, sort by the season averages, say so in the JSON (`by` with `"window":"season"`), never guess a stat id. If the user has a specific player in mind, add him by name.

If any ESPN call fails, fall back to the league's ordinary pages through the same ladder (text of settings, roster and matchup pages), then pasted text.

## The free-agent pool (issue #48)

Hosts have hundreds of free agents; send the ones the matchup needs, not the most rostered. For a pickup or streaming question:

1. **Run the matchup first** (with the real opponent; the waiver and matchup skills read it anyway). Its `matchup.category_status.categories` labels each category `decided`, `in_play` or `swing`.
2. For each `in_play` or `swing` category, read the free-agent list **sorted by that category's stat**, from the **last 7 or last 15 days** view where the host has one (Yahoo: last 7 or last 14; ESPN: last 7 or last 15), and keep the top 20. Skip decided categories. For turnovers, sort lowest first.
3. Read one more list **sorted by percent rostered** as a fallback.
4. When the user names target categories ("I'm going for assists", "points, assists and TO"), read those lists even if the status says otherwise, and send them as `targets`.
5. Send every list as it was read, in `candidate_lists`, each `{"by": "<category or pct_rostered>", "window": "last7" | "last15" | "season", "players": [{"name", "positions", "injury", "return_date"}, ...]}` (`waiver.candidate_lists`, or `matchup.daily.stream.candidate_lists` for streaming). The engine merges them: the top 15 per category (20 per target), 5 by percent rostered, de-duplicated, players tagged Out and players the user excluded dropped, players with no game left dropped, more games (for streaming: games on the days the user has an open lineup slot) first, at most 60. It only chooses who is simulated; the ranking is still measured.
6. How the pool was built is in the JSON (`pool`: the sorts, names read, how many were dropped and simulated). Say it only if the user asks.

## Other hosts (Sleeper, CBS, Fantrax, and so on)

No recipe is bundled. Use the same ladder: a connected tool, then the pages in the browser (settings, team roster, matchup, available players), then paste. Read what the page shows and map it to the engine's names; never guess.

## After reading

1. Show the user what you read in compact form: settings (a one-line card summary), their roster, the opponent and roster if relevant, the banked score if relevant, the candidate list if relevant. Ask **one** confirmation. Misread names and a wrong spot count are the most likely source of a wrong answer.
2. If an item could not be read by any route, name it and ask for exactly that item.
3. Do not save the roster. Only the league card is saved (see `setup`).

## Roto leagues (standings and every roster)

A roto question needs the **standings** (every team's season totals) and **every team's roster**, not a weekly matchup.

- **Yahoo:** standings at `/nba/<league-id>` (league home) or the "Standings" tab: read every team's total for each scored category. Yahoo shows season totals for counting categories and only FG% and FT% for shooting: pass the percentages (the result is labelled `SHOOTING ESTIMATED`). Each team's roster is its team page, `/nba/<league-id>/<team-id>`; read all of them (one page per team, in parallel).
- **ESPN:** the `mTeam`, `mRoster` and `mStandings` views of the league endpoint return every team's roster and each team's season totals per category, including made and attempted counts for FG and FT (use them: the result is then exact). Read from a tab on fantasy.espn.com as above.
- Put each team's totals under the host's category names, add `FGM`/`FGA`/`FTM`/`FTA` when available, and mark the user's own team `me: true`. Tell the user which teams or rosters you could not read; the script needs all of them.
