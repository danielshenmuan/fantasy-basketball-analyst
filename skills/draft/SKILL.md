---
name: draft
description: Live snake-draft help for head-to-head category leagues (the standard nine or any custom list) and head-to-head points leagues. Use when the user is drafting, or about to, and asks who to pick, "I'm on the clock", "who should I take at pick 5", or "best player available for my team". Reads the draft room (league size, your pick slot, every pick so far, the available players with positions) and ranks the best available players by how much each raises your season-long week win chance, measured by finishing the rest of the draft many times with each one on your roster. Not for roto, auction or keeper drafts.
---

# Fantasy basketball: draft help

At your pick in a snake draft, ranks the best available players by what each does to your season-long chance of winning a week. A script does all the math (ADR 0005): it shortlists the best available by measured value, then for each one finishes the rest of the draft many times with him on your roster and plays the finished league's weeks. **Never recommend a pick from your own judgment, ADP or a ranking site: only report what the script measured.**

This skill is read-only. Never ask for a password, and never make a pick for the user.

**Supported:** snake drafts in head-to-head category leagues (any category list the other skills support) and head-to-head points leagues. **Not supported:** roto, auction drafts, keeper values, mock-draft practice. Say so plainly if asked.

## How a run goes, with an example

Made-up players and numbers. The user is in a 12-team draft, picking 5th, and says: "I'm on the clock, who should I take?"

1. **Claude reads the draft room**: the four picks made so far in order, and the available players with their positions. There is no connector call for a draft room, so this is the one skill where Claude writes the picks and the available list into the request itself: copy the names exactly as shown.
2. **Claude runs the calculator** with that list: `{"league":{"teams":12,"roster_spots":13,"format":"h2h_each_category"},"draft":{"my_slot":5,"picks":["Player A","Player B","Player C","Player D"],"available":[{"name":"Player E","positions":"SF"}, ...]}}`.
3. **The calculator does the rest, in code**: it works out whose pick it is from the snake order, shortlists the best players left, and for each one finishes the rest of the draft many times with him on the user's roster and plays out the weeks. It returns Player E at 4.90 expected categories won a week, Player F at 4.89 and Player G at 4.82, with E and F in the `tie_group`.
4. **Claude gives the answer in two lines, with no opinion of its own**: "Pick 5: Player E, 4.90 categories a week. Player F is as good within the noise (4.89); Player G is next at 4.82."
5. **The next pick is the same run again**, with every pick made since added to `picks`. If it is not the user's turn, the calculator stops and says which pick is theirs.

## What you need

1. **League settings** from the league card (or ask): `teams`, `roster_spots` (active spots, not IL), `slots` when the league has positions, `categories` or `scoring`, and `format` (`h2h_each_category` or `h2h_one_win`).
2. **Your pick slot**: your place in the first round (1 = first pick).
3. **Every pick made so far, in order**, as the draft room shows them. The script works out whose pick each one was from the snake order.
4. **The available list with positions**, when the draft room shows it (it usually does): send it as `draft.available` (`[{"name":"...","positions":"PG,SG"}]`, the first 150 or so is enough). With it, only those players are candidates, and in a league with `slots` your lineup is filled by position. Also send your own drafted players' positions as `draft.my_positions` (`{"Name":"PG,SG"}`).

Read the draft room with the same route ladder as `../analyst/reading-a-league.md` (a connected league tool, Claude in Chrome, the built-in browser, pasted text, a screenshot). A pick clock is short: **do not ask for confirmation before each run**; show the pick number and your roster in one line with the answer instead.

## Run

```bash
node "$SKILL_DIR/../team-check/scripts/analyze.mjs" --snapshot https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json --input draft.json
```

If it fails because `node` is not found, it is the missing Node.js: say the one line in "Needs Node" in `../analyst/reading-a-league.md` instead, before the draft starts if you can.

```json
{"league":{"teams":12,"roster_spots":13,"format":"h2h_each_category"},
 "draft":{"my_slot":5,"picks":["Nikola Jokic","Shai Gilgeous-Alexander","Victor Wembanyama","Luka Doncic"],
          "available":[{"name":"Anthony Edwards","positions":"SG"}], "my_positions":{}}}
```

It answers in about one second (10 candidates, 120 finished drafts each). If it is not the user's pick, it stops and says which pick is theirs: tell them, and run again when they are on the clock.

## Reading the output

- `say`: one sentence to lead with. Then `candidates` in order: `name`, `score` (`week_win_pct` in one-win and points leagues, expected categories won a week in each-category leagues; see `scored_by`), `gap` to the best with `gap_noise`.
- **`tie_group`**: the top choice and every candidate within the simulation noise of him. Name the top choice, then say the others in the tie group are as good within the noise. Never call one player a "must pick" when the tie group has more than one name.
- `there_next_pick`: the share of simulated drafts in which that player is still there at your next pick if you pass on him now. Quote it only when the user asks "will he be there" or "can I wait".
- `weights` (category leagues): how much each category counts in the shortlist. Do not quote unless asked; never call it a punt.
- `not_valued`: drafted players with no NBA line (rookies). Say once that rookies are not valued and count as replacement level; never invent a number for one.
- `assumptions` and `warnings`: pass on any `WARNING:` line first. Say once per draft that real drafters follow host rankings and ADP, not our values, so who is still there is an estimate.

Keep the answer short: the pick clock is running. Two lines are enough: the top choice and the tie group with their numbers, then one caveat if there is a warning.

## Data and season

Values are each player's rest-of-season form. Before opening night that is last season alone. Draft help has been checked by back-tests on past seasons (docs/draft-help.md), not yet in a real draft.
