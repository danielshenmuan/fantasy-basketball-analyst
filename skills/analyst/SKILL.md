---
name: analyst
description: Single entry point for fantasy basketball help. Use when the user says anything general about their fantasy basketball team, such as "check my team", "how am I doing", "this week's matchup", "will I win this week", "who should I pick up", "should I drop X", "is this trade good" or "set up my league", and has not named a specific skill. Reads the saved league card first, asks at most one question, and runs the right skill (setup, team-check, matchup, waiver, trade or outlook). Works for head-to-head category, head-to-head points and rotisserie (roto) leagues; in roto there is no weekly matchup or playoff outlook, and the team check gives the season finish. Read-only.
---

# Fantasy basketball analyst: start here

One door for every request. Work out what the user wants, make sure the league is known, and hand off to the right skill. **Ask at most one question in total**, and only if the answer cannot be worked out from the request or the saved card.

Read-only: never send adds, drops, trades or lineup changes, and never ask for or type a password.

## 1. Find the league card first

Look in this order and stop at the first hit:
1. A "FANTASY LEAGUE CARD" in the conversation, custom instructions or memory.
2. `~/.fantasy-analyst/*.json` (one file per league). If there is exactly one, use it. If there are several, match the league the user named; if they did not name one, that is your one question ("Which league: A or B?").
3. No card: run the `setup` skill first (it reads the league, saves a card, and runs a first team check). Tell the user in one line that you are setting the league up once, and that you will then answer the original question. After setup, carry on to step 2 with what they asked.

If the user asks to set up, connect or re-import a league, go straight to `setup`.

Show the league in one line (name, host, categories or points scoring, teams) so a wrong league is caught early. That line is a statement, not a question.

## 2. Route the request

| The user is asking about | Run |
|---|---|
| Their team in general: strengths, weaknesses, "is my team good", "check my team", "how am I doing" | `team-check` |
| This week's opponent, "will I win", "who has more games", the score so far | `matchup` |
| Free agents, "who should I pick up", "drop X", "stream a spot", "is Y worth adding" | `waiver` |
| A trade offer, "does this trade help", "find me a trade with team Z" | `trade` |
| "Will I make the playoffs", "what seed", "title odds", "rest of the season", "how many wins will I finish with" | `outlook` |
| "What if X is out / back Thursday", "who do I start/bench today", "stream a spot for the rest of the week" | `matchup` (scenarios and daily options) |
| Setting up or changing the league | `setup` |

In a roto league (`format: roto` on the league card) there is no weekly opponent or playoff bracket: send matchup and outlook requests to `team-check`, which gives the expected season finish and the chance of each place, and say why in one line. Team check, waiver and trade work in roto, points and category leagues; matchup and outlook in points and category leagues.

If the request fits two rows (for example "check my team and my matchup"), run both, matchup after team-check, and read the league only once. If it fits none, or is only "help", **the one question** is: "Do you want a team check, this week's matchup, a pickup, or a trade?" Do not ask it when the request already says which.

Do not tell the user which skill you are calling or explain the routing; just do the work and say what you measured.

## 3. Read the league once

Follow `../analyst/reading-a-league.md`: read, in one pass and without asking for pasted text, the items the chosen skill needs (settings only if there is no card, the user's roster, the opponent and the live score for a matchup, the free-agent list for a pickup). The same read serves every skill you run in this turn. Then show what you read and ask for one confirmation before running the engine; that confirmation counts as your one question when no other was needed.

## 4. Hand off

Run the chosen skill's steps using what you already read; do not read the league a second time. Follow that skill's rules for numbers and advice: measured only, no advice of your own, never show Fantasy Value, no punt or draft help. When any result has `schedule_incomplete: true`, say so first, before any trade, waiver, matchup or outlook number: the NBA schedule still has games with a team to be announced, so some game counts may be low. State the benchmark before any percentile (`percentile_basis`), and call the daily-lineup number the "week win chance with daily lineups".

If the engine cannot run, say the analysis is unavailable. Do not estimate.
