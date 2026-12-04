# Trade veto-risk note (issue #50)

**What it is.** A note on trade evaluation and trade search saying a deal may look lopsided to the league, by the two numbers other managers see on the host: overall rank and percent rostered. It is **a heuristic for how the deal looks, not a measured veto rate**: no veto outcomes exist to measure one. It is information only. It never blocks, filters or re-orders a trade; every simulated number and the order of search offers are the same with or without it.

**When it shows.** Only when the league's trade review (`league.trade_review`, read from the settings page in setup and saved on the league card) is `league_vote` or `commissioner`. With `none` there is no note. A league card without the setting gets the note as a general caution ("In leagues that review trades, deals that look this uneven can be vetoed.").

**What is compared.**

- Rank: the host's overall rank (`rank` on each player, read with the rosters). If any player in the comparison has no host rank, every player is compared on the engine's own player value rank (its rank among all players it estimated, by the same value it uses for lineups, so it follows any change to that value), and the note says so ("ranks by this model's player value"). Roto has no single player value, so in roto only host ranks and percent rostered are compared.
- Percent rostered: the host's figure (`pct_rostered`, 0-100), when given for both players.
- One for one: the two players. Two for one and larger: the best-ranked player on each side (the usual way a deal looks lopsided is a star for several lesser players).

**Rule.** A pair looks lopsided when

- the worse rank is at least **4** times the better one **and** at least **80** places below it, or
- percent rostered is **50** points or more apart.

The ratio carries the "how far apart for players this good" part (40th against 160th is lopsided; 140th against 180th is not), and the gap keeps it from firing among stars (1st against 4th).

## How the thresholds were set

There is no veto data, so the thresholds come from the gap distribution of the deals the engine itself proposes: the one-for-one offers its trade search produces between realistic rosters. The note should fire only at the extreme of that distribution, so that an ordinary offer from the search is not flagged.

`engine/scripts/veto-gap-measure.ts` drafts a 12-team, 13-spot league two ways (by the engine's value with noise, and by points + rebounds + assists, as in the card samples), runs the offer search for every ordered pair of teams (132 searches per draft, top 5 each), and records the engine value ranks of each offer's two players. Snapshot `skills/team-check/data/snapshot.json`.

1,196 offers (597 from the value draft, 599 from the counting-stats draft). Rank ratio and gap of the two players in each offer:

| Percentile | 50th | 75th | 90th | 95th | 99th |
|---|---|---|---|---|---|
| Rank ratio (worse / better) | 1.7 | 2.4 | 4.3 | 5.8 | 12.2 |
| Rank gap (places) | 52 | 85 | 115 | 142 | 195 |

Share of offers flagged (percent) by each pair of thresholds:

| | gap >= 40 | 60 | 80 | 100 | 120 |
|---|---|---|---|---|---|
| ratio >= 3 | 18.1 | 17.0 | 15.3 | 11.5 | 6.7 |
| ratio >= 4 | 11.2 | 10.7 | **9.7** | 7.8 | 5.0 |
| ratio >= 5 | 6.8 | 6.3 | 5.5 | 5.3 | 4.3 |
| ratio >= 6 | 4.5 | 4.0 | 3.3 | 3.1 | 2.1 |

**Chosen: ratio >= 4 and gap >= 80**, which flags the most extreme tenth of the engine's own offers (9.7%). It keeps the cases that plainly look uneven: 40th for 160th (ratio 4, gap 120, the example in the issue) and a top-5 player for the 85th (ratio 17, gap 80). A stricter pair such as ratio >= 4 and gap >= 120 (5%) would miss the second; a looser one flags offers in the body of the distribution (ratio >= 3 already reaches the 75th-percentile gap). This is a choice about where "looks lopsided" starts, informed by the distribution, not a measured veto threshold.

Re-measured on 2026-12-04 (same script and snapshot): with the engine before #59 the chosen pair flags 10.5% of 1,185 offers; with player FG% / FT% from made and attempted shots (#59) 12.0% of 1,193; with swaps for a player with few games this season held out of the offers (#60) 10.9% of 1,153 (90th-percentile ratio 4.9, gap 137). Still about the most extreme tenth, so the thresholds stay.

Percent rostered could not be measured the same way (the data has no host rostered figures). Its threshold, **50 points**, is set by hand: about the difference between a player on nearly every roster and one on fewer than half, the plain-sight version of the same gap. It is the least grounded part of the rule and is labelled as such.

## Output

- Evaluate: `trade.veto_note` (roto: `trade.veto_note`), present only when the rule fires.
- Search: `offers[i].veto_note`, beside the offer; offers are never dropped or re-ordered because of it.
- Fields: `rank_source` (`host`, `engine` or `none`), `basis` (`one_for_one` or `best_player`), `you_give` and `you_get` (the players compared, with rank and percent rostered), `rank_ratio`, `rank_gap`, `rostered_gap`, `trade_review` (`unknown` when not given) and `text`, one sentence to relay.
- Trade card: evaluate adds `text` as a note line; search adds a line per flagged offer and one line on who may veto. It is a warning that changes how a number is read, so it is allowed under the no-method-notes rule.

Skill text describes it as a note about how the deal may look, never as advice to change the deal.
