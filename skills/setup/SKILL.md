---
name: setup
description: One-time fantasy basketball league setup. Use when the user wants to set up their fantasy basketball league, connect or import their Yahoo or ESPN league, or has no saved league profile yet. Reads the full league settings and roster, runs a first team check, and saves a league card (and a profile file where files are allowed) that the other fantasy basketball skills read. Reports measured strengths and weaknesses only; it never proposes a punt as judgment.
---

# Fantasy basketball: league setup

Run this once per league. It reads the user's league, shows them what it found, reports what was measured, and saves a **league card** so later questions ("check my team", "who should I pick up") start from the right settings.

This skill is **read-only**. Never send adds, drops, trades or lineup changes. Never ask for a password, and never type one. If a site needs a login, ask the user to sign in themselves.

## How a run goes, with an example (Yahoo, plugin connected)

Made-up league and numbers. The user says: "Set up my league."

1. **Claude checks for a saved card** (`~/.fantasy-analyst/*.json`) and finds none, then calls `yahoo_connection`. It is not signed in, so `yahoo_sign_in` returns a link; the user approves read-only access and `yahoo_finish_sign_in` completes it.
2. **The connector lists the user's teams**: `yahoo_my_teams` returns two. Claude asks its one question, "Which league: Sample League or Office League?", and the user picks Sample League.
3. **The connector reads the league, in code**: `yahoo_league({ league_key: "466.l.1001", team_key: "466.l.1001.t.3" })` returns the settings already in the calculator's form (12 teams, 10 starters, 3 bench, 2 IL, each category counts, daily lineups, 4 adds a week, the two-week periods, the playoff dates), and `yahoo_roster` returns the roster with positions and injury tags.
4. **Claude shows what was read and asks for a confirmation**, with what Yahoo did not send: how a tied category counts, and "Do you punt any categories? (optional)". The user says a tie is half a win, and no punt.
5. **The calculator runs the first team check**, through the `team-check` skill. Claude reports only its numbers: "Strongest: assists, better than 81% of simulated teams. Weakest: blocks, better than 22%. You win a typical week 54% of the time."
6. **Claude saves the card**: the league and team keys and what the user said (tie rule, strategy). The settings and roster are not saved: they are read live from Yahoo every time.

Next time, "check my team" starts from the card, with no setup. On ESPN, other hosts or pasted text, steps 1 to 3 are the routes in section 3, and the card holds the full settings.

## 0. Check Node before anything else

In Claude Code, before the first question to the user and before any route, follow "Needs Node" in `../analyst/reading-a-league.md`: when the `yahoo_*` tools are not in this session and you can run commands, run `node --version`. If Node is missing or older than 18, send only that section's one line and stop. Ask nothing else and try no other route, because no number can be worked out without Node. Where you cannot run commands, skip this step.

## 1. Existing profile

Look for any saved league file, `~/.fantasy-analyst/*.json` (one file per league; older setups used `league.json`). If one exists, show the user its contents in plain words (host, league name, teams, roster spots, IL slots, strategy) and ask whether it is still right. If yes, stop here and tell them they can ask for a team check. If they have more than one league, keep one file per league: `~/.fantasy-analyst/<league-name>.json`, and ask which one they mean.

If you cannot read files, skip this step and go on.

## 2. Find out where the league lives

Ask which site hosts it (Yahoo, ESPN, Sleeper, CBS, or other) and ask them to name the league or paste its URL, in a single question. If they have several, ask which one. If the browser is already on the league page, take the host and id from it instead of asking.

## 3. Read the league and roster: try every route, in this order

Read everything in one pass without asking the user to paste: follow `../analyst/reading-a-league.md` for the per-host recipes (Yahoo pages, ESPN data endpoints, how ESPN scoring items map to `league.categories` or `league.scoring`). Ask for pasted text only when those fail. In short, move to the next route only when the one before is unavailable or fails.

1. **A connected league tool** (an MCP connector or plugin for that site), if one is available in this session. For Yahoo this is the plugin's Yahoo connector: `yahoo_connection`, the one-time sign-in if needed, `yahoo_my_teams` to pick the league, then `yahoo_league` (every setting below except the tie rule, tiebreakers and the trade review when Yahoo does not send it) and `yahoo_roster`. See "Yahoo-linked mode" in `../analyst/reading-a-league.md`. When the `yahoo_*` tools are missing, step 0 has already checked Node, so move on to the next route.
2. **Claude in Chrome**, which works in the user's own signed-in browser. If its tools are not loaded, load them first. Open the league in a new tab, and read the settings page and the roster page.
3. **The built-in browser or computer use**, if the session has one. If the site needs a login, ask the user to sign in in that window, then continue.
4. **Pasted text.** Ask the user to open the league's settings page and roster page, select all, copy, and paste.
5. **Screenshots.** Ask for screenshots of the same pages and read them.
6. **Typing it out.** Last resort: ask the questions in step 4 one at a time.

Do not stop at the first failure. If a route fails, say why in a few words and try the next one. The one exception is missing Node (step 0): it ends the run, and no other route is tried. If every route fails, say so and give the user exactly what to paste.

## 4. What to collect

Read the whole settings page, not just the roster size. Write down what is there and leave out what the league does not have.

**Scoring** (read first)
- Category league, points league, or roto. The analysis supports **head-to-head category leagues with any mix of the supported categories** (PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO, plus FGM, FGA, FTM, FTA, 3PA, 3P%, OREB, DREB, PF, A/T, MIN, DD (double-doubles) and TD (triple-doubles)). Copy the league's category names exactly as the host shows them; they go in the card and in `league.categories` of every request. Ask how a tied week counts (a tie, or a tiebreaker category) and record it. **Head-to-head points leagues** are supported too: read the scoring page and copy every stat with its weight exactly (the card and `league.scoring` hold them); ask whether there is a weekly games cap or minimum and record it, though the analysis does not model it. **Roto leagues** are supported for the team check, waiver adds and trades: record `format: roto`, the categories, and how ties are scored if the league says (default: tied teams split the points); the standings and every team's roster are read at question time, not saved. If the league uses a stat not on the list, say so plainly, still save the profile, and stop there. Do not approximate.
- The category list and how many there are.
- **The head-to-head format.** It changes every number the plugin gives, so never assume it; record exactly one value as `format`:
  - `h2h_each_category`: every category counts in the standings as its own win, loss or tie (a 5-4 week adds 5 wins and 4 losses to the record). Yahoo calls it "Head-to-Head - Categories" (Yahoo's default); ESPN's scoring type is `H2H_CATEGORY` ("Head to Head Each Category").
  - `h2h_one_win`: the week is one win for whoever takes more categories. Yahoo "Head-to-Head - One Win"; ESPN `H2H_MOST_CATEGORIES` ("Head to Head Most Categories").
  - `points` (head-to-head points, with `scoring`) or `roto`.
  Read it from the settings page (Yahoo: "Scoring Type"; ESPN: `scoringSettings.scoringType`). If it is not shown, check the standings: when every team's wins + losses + ties is a multiple of the number of categories (a 9-category league after six weeks: 54), it is `h2h_each_category`; when the totals equal the weeks played, it is `h2h_one_win`. If neither settles it, ask the user one question: "Does each category count as its own win in your standings, or is the week one win?"
  - Each-category leagues: also record what a tied category is worth in the standings as `tie_value` (Yahoo and ESPN count a tie as half a win in the win percentage: 0.5, the default). Send it as `league.tie_value` only when it is not 0.5.

**Structure**
- League name, host, URL or league id, your team name
- Number of teams
- Starting spots (players who count each week) **and the slot list** (PG, SG, G, SF, PF, F, C, Util), bench spots, IL slots **and which injury statuses the league lets into IL**
- Lineup lock: daily or weekly
- Weekly add limit
- Matchup length (usually one week) **and every matchup period longer than a week**, with its first and last day. Hosts merge two NBA weeks into one matchup when the NBA schedule is thin: the **NBA Cup knockout week** (2026-27: Mon 2026-11-30 to Sun 2026-12-13) and the **All-Star break week**. Read them from the league's schedule page (Yahoo shows each matchup's date range in the week header and on the schedule; ESPN lists matchup periods with their scoring periods), never from memory: leagues differ. Save them as `matchup_periods`; tell the user which periods are two weeks long, and that the matchup, waiver, trade and outlook numbers treat each one as a single matchup with all its games.

**Season end**
- Playoffs: how many teams, which week they start (and that week's Monday), how many weeks they last, and the last day of the playoffs (the fantasy season's end)
- Tiebreakers (for a tied category and for the standings)
- Waiver type and the trade deadline
- **Trade review**: how the league reviews trades, from the trade settings (Yahoo: "Trade Review" says League Votes, Commissioner or None; ESPN: "Trade Review" / veto votes). Save it as `trade_review`: `league_vote`, `commissioner` or `none`. The trade skill uses it only for its note on how a deal may look to the league.

**Your roster**
- Every player, with IL players marked

## 5. Confirm

Show what you read: the league settings as a short list, and the full roster. Ask the user to confirm. Misread names and a wrong spot count are the most likely sources of a wrong answer. Fix what they correct.

## 6. First team check

Run the team-check skill on this roster (the script is `skills/team-check/scripts/analyze.mjs` in this plugin). When the chat app can draw visuals, always add `--team-card-html card.html` (and `--standings-card-html` in roto) and show the card first, exactly as written. Then give the picture in a few lines: the categories the team is built to win and the ones it is losing, and the week win chance. Before the first percentile, say in one clause what it compares with (`percentile_basis`: simulated drafts of a league the same size, not a rank in this league; IL players left out).

Follow the team-check skill's "How to talk about it": only notes that change what the user should do or how much to trust a number (the schedule warning first, names not found, two-week periods), at most 2-3. No disclaimers ("not a prediction", "read-only", "entertainment"), no method notes.

## 7. Strategy and punts: measured only

Never offer a punt, a build, or a "give up this category" suggestion as your own judgment. A statistical punt recommendation comes from comparing the best roster the user could build with a category conceded against without it, and that needs the waiver and trade tools, which are not available in this skill.

So at this step:
- Report only what was measured: which categories the team is built to win and which it is losing.
- If the user asks whether to punt something, say the analysis cannot recommend one, and give the measured view instead.
- Ask once, at the end of setup, in a category league: "Do you punt any categories? (optional)". Save only what they answer; "no" or no answer saves `strategy: null`. Never suggest which ones.
- Do not store a punt in the profile unless the user states one themselves, and then save it as their stated choice, not as a finding. Save it as the categories exactly as the league names them: on the card `Stated strategy: punt FT%, TO`, and in the JSON `"strategy": {"punt": ["FT%", "TO"]}`. The `trade`, `waiver` and `team-check` skills pass it as `punt` (team check: top-level `punt`) and report punt fit beside the overall numbers, each naming the punt in one line ("Using your stated punt of FT% and TO from your league card"); a punt stated in chat overrides the card for that request. A points league has no categories to punt: do not save one there.

## 8. Save the league card

**Yahoo-linked mode** (the league was read with the Yahoo connector): save only `"host": "yahoo"`, `league_name`, `team_name`, `league_key`, `team_key`, `tie_rule`, `tie_value`, `strategy` and `updated_at`, and on the printed card the same plus "Settings: read live from Yahoo". Every other setting is read again with `yahoo_league` at the start of each session (2 calls), because Yahoo's agreement does not allow keeping its data. If the connector later fails, read the settings from the Yahoo pages as below.

Print the **league card**: a short block of plain text the user can save and paste back later. This is the portable form and it works in any chat app:

```
FANTASY LEAGUE CARD
Host: Yahoo
League: Example League (id 12345)
Team: My Team
Format: h2h_each_category (head-to-head, each category counts), 9 categories (PTS REB AST STL BLK 3PM FG% FT% TO)
Tie rule: equal categories won = a tied week
Teams: 14   Starters: 10   Bench: 3   IL: 4
Slots: PG SG G SF PF F C C UTIL UTIL   IL accepts: OUT
Lineup: daily   Weekly adds: 4   Matchup: 1 week (two weeks: 2026-11-30 to 2026-12-13 NBA Cup; the All-Star period as read)
Playoffs: 8 teams, from week 21 (Mon Mar 8), 3 weeks, season ends Mar 28
Tiebreakers: category tie = no win for either side
Waivers: priority   Trade deadline: Feb 20   Trade review: league vote
Stated strategy: none
Card date: 2026-11-23
```

Tell the user to save it in their app's custom instructions, memory or project notes, and to paste it at the start of a chat if the app does not remember it.

If you can write files (Claude Code, Cowork), also save the same facts as JSON to `~/.fantasy-analyst/league.json` (create the folder if needed; one file per league, named after it, when there are several):

```json
{
  "version": 1,
  "host": "yahoo",
  "league_name": "Example League",
  "league_url": "https://...",
  "team_name": "My Team",
  "teams": 14,
  "roster_spots": 13,
  "starters": 10,
  "bench_spots": 3,
  "il_slots": 4,
  "il_eligible_statuses": ["OUT"],
  "slots": ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"],
  "categories": ["Points", "Rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Field goal percentage", "Free throw percentage", "Turnovers"],
  "tie_rule": "tied week",
  "scoring": null,
  "format": "h2h_each_category",
  "tie_value": 0.5,
  "lineup": "daily",
  "weekly_add_limit": 4,
  "adds_effective": "same_day",
  "matchup_periods": [{ "start": "2026-11-30", "end": "2026-12-13" }],
  "playoffs": { "teams": 8, "start_week": 21, "weeks": 3, "first_week": "2027-03-08" },
  "season_end": "2027-03-28",
  "tiebreakers": "...",
  "waivers": "priority",
  "trade_deadline": "2027-02-20",
  "trade_review": "league_vote",
  "strategy": null,
  "updated_at": "2026-11-23"
}
```

`format` is `h2h_each_category`, `h2h_one_win`, `points` or `roto`; send it as `league.format` with every request (and `tie_value` as `league.tie_value` when it is not 0.5). An older card that says only "head-to-head" or `"format": "h2h"`, or has no format, is read as one win per week, and every answer then carries the engine's warning; run setup again (or check the standings as above) and save the real format. `slots` are the starting lineup slots exactly as the host lists them (bench and IL are not lineup slots); `il_eligible_statuses` are the injury statuses this league lets into an injured-list slot (Yahoo: IL takes players the host marks OUT or INJ, IL+ also day-to-day; ESPN: OUT). Read both from the league settings page, never from memory: each league sets its own. If the league changes them, the user tells the analyst and setup is run again; the card shows the date it was read. `lineup` is `daily` or `weekly` (send it as `league.lineup_lock`). `adds_effective` is when a free agent added today can play: `same_day` (Yahoo and ESPN free agents; the default) or `next_day` (read it from the league's transaction settings; send it as `league.adds_effective`). `trade_review` is `league_vote`, `commissioner` or `none` (send it as `league.trade_review` with every trade request; an older card without it: leave it out, and the trade note shows as a general caution). `strategy` is `null` unless the user stated a punt (`{"punt": [...]}`, see step 7). `matchup_periods` lists only the periods longer than a week (an empty list when there are none); send it as `league.matchup_periods` in every request, so the engine models those weeks as one matchup (older cards with `matchup_weeks` instead: read the periods from the host and save them). `season_end` is the last day of the fantasy playoffs and `playoffs.first_week` the Monday of the first playoff week (YYYY-MM-DD, read from the league's schedule page); send both as `league.season_end` and `league.playoffs` (`{"first_week": ..., "teams": ...}`) with every trade, waiver and outlook request, so rest-of-season numbers stop when the fantasy season does (an older card without them: read them from the host and save them). `roster_spots` is the number of non-IL players on the roster (starters plus bench); `starters` is how many count each week. **Do not save the roster**: it changes daily, so read it fresh each time. Do not save passwords or tokens.

Finish with one line: what was saved and where, and that they can now ask about their team, matchup, pickups or trades.
