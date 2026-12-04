# Decided, in play, swing: when can nothing still change a category?

Issues #47 and #54. A pickup answer should talk only about categories a pickup can still change, and say once which ones it cannot. Code: `engine/src/catstatus.ts`; output: `matchup.category_status` (a real opponent only). Back-test: `engine/scripts/category-status-backtest.ts`. This page sets the two thresholds from real 2025-26 outcomes; nothing else in the engine was tuned.

## The labels

Each category is labelled by **"can anything still change it?"**, not by its win chance alone.

- **Decided.** The side behind gets the best realistic pickups for that stat: the free agents with the highest expected total over their games left (for FG% / FT%, the ones that raise its final percentage most), as many as the adds left allow (at most 3; 3 when the adds left are not given; none in a weekly-lock league), added for all their games left with nobody dropped. The matchup is re-simulated. When the side behind's chance is still under **1%** and at least **35%** of the period's lineup games have been played (the smaller share of the two sides), the category is decided. When you lead, the opponent gets the pickups. Turnovers: a pickup only adds turnovers, so the test is the current chance.
- **Out of reach** (decided at any point of the period): even with 4 standard deviations of the simulation's own luck on the games left (the side behind lucky, the leader unlucky), plus its best pickups, the side behind cannot catch up.
- **Swing:** the chance is 30% to 70% and your best pickups move it 5 points or more (the owner's definition in the issue).
- **In play:** everything else. When unsure, a category is in play.

The free agents the test uses are the 250 players ranked just below the ones a league of this size rosters (teams x roster spots, by value), plus any streaming candidates sent, minus both rosters and anyone the user excluded. The back-test used the same definition. A pickup on top of a full lineup with nobody dropped is more than a real move can do, so the test leans toward "in play".

Two-week matchup periods (NBA Cup knockout, All-Star week): the share played is the share of the whole period's games, and the luck is the period's luck.

## Method

- Data: every player game of 2025-26, the 18 full weeks from week 6 (the export in `calibration-backtest.ts`).
- Each week: the 156 best players by value on games before the week (a 12-team, 13-player league) are the rostered pool; the next 250 with at least 5 games are the free agents. 150 random pairs of 13-player rosters per week, every roster playing all 13.
- Each pair is checked at the end of every day, Monday to Saturday: each side's real stats banked so far, and the games left from each player's per-game averages before the week times his team's games left on the schedule (what the product does). The engine quotes each category with that live score (1,000 simulated weeks), then runs the reachability test with 0, 1 and 3 pickups.
- The outcome is the real week, with the **real stats of the chosen free agents** over the rest of the week added to the side behind. "Flipped": the side behind won the category anyway.
- 437,400 category checks (18 weeks x 150 pairs x 6 days x 9 categories x 3 pickup counts).

## Results

Flip rate of the side behind, by share of the week played (rows) and its quoted chance after its best pickups (columns), out-of-reach categories counted separately. Quotes near 0% early in the week are not 0%: before a third of the week, a quoted 0.5% to 1% still flipped 4% to 8% of the time. Once about a third of the games are played, the same quotes almost never flip.

**0 pickups** (k = 0). Flip rate (cases).

| Share played | 0.0%-0.5% | 0.5%-1.0% | 1.0%-2.0% | 2.0%-3.0% | 3.0%-5.0% | 5.0%-10.0% | Out of reach |
|---|---|---|---|---|---|---|---|
| 0-20% | 4.3% (1098) | 8.2% (535) | 9.2% (811) | 8.3% (695) | 12.4% (1140) | 16.9% (2611) | 0.0% (2) |
| 20-35% | 2.5% (1248) | 4.0% (526) | 5.5% (777) | 7.2% (696) | 9.6% (1151) | 12.8% (2413) | 0.0% (11) |
| 35-50% | 0.4% (2282) | 1.5% (839) | 2.6% (1120) | 4.2% (849) | 5.3% (1468) | 7.5% (2963) | 0.0% (40) |
| 50-65% | 0.2% (3086) | 1.1% (829) | 2.4% (1053) | 1.7% (757) | 4.6% (1314) | 6.7% (2465) | 0.0% (167) |
| 65-80% | 0.1% (6094) | 0.1% (1346) | 1.1% (1586) | 1.3% (1211) | 2.4% (1723) | 4.9% (3002) | 0.0% (1095) |
| 80-100% | 0.0% (4047) | 0.0% (641) | 0.7% (734) | 1.9% (473) | 1.9% (693) | 3.3% (1161) | 0.0% (3040) |

**1 pickup** (k = 1). Flip rate (cases).

| Share played | 0.0%-0.5% | 0.5%-1.0% | 1.0%-2.0% | 2.0%-3.0% | 3.0%-5.0% | 5.0%-10.0% | Out of reach |
|---|---|---|---|---|---|---|---|
| 0-20% | 2.7% (255) | 8.2% (183) | 10.2% (285) | 7.6% (276) | 9.5% (496) | 15.8% (1282) | - |
| 20-35% | 0.9% (350) | 1.8% (226) | 6.1% (377) | 6.4% (314) | 6.2% (546) | 10.2% (1365) | 0.0% (2) |
| 35-50% | 0.3% (979) | 0.5% (435) | 1.3% (623) | 3.6% (496) | 3.3% (917) | 5.7% (1994) | 0.0% (3) |
| 50-65% | 0.2% (1653) | 0.7% (565) | 0.7% (748) | 1.3% (555) | 3.0% (1024) | 4.7% (1840) | 0.0% (50) |
| 65-80% | 0.1% (4302) | 0.3% (1014) | 0.5% (1333) | 1.1% (967) | 0.8% (1416) | 2.8% (2841) | 0.0% (483) |
| 80-100% | 0.0% (3524) | 0.2% (639) | 0.3% (736) | 1.0% (501) | 1.2% (681) | 2.3% (1193) | 0.0% (1829) |

**3 pickups** (k = 3). Flip rate (cases).

| Share played | 0.0%-0.5% | 0.5%-1.0% | 1.0%-2.0% | 2.0%-3.0% | 3.0%-5.0% | 5.0%-10.0% | Out of reach |
|---|---|---|---|---|---|---|---|
| 0-20% | 1.5% (66) | 13.5% (52) | 10.7% (103) | 6.7% (90) | 10.0% (180) | 16.2% (463) | - |
| 20-35% | 1.3% (79) | 2.8% (72) | 3.4% (117) | 5.6% (107) | 8.8% (215) | 12.5% (502) | - |
| 35-50% | 0.0% (281) | 0.0% (163) | 1.7% (233) | 2.8% (211) | 3.1% (391) | 4.4% (911) | - |
| 50-65% | 0.0% (629) | 0.0% (263) | 1.2% (340) | 0.3% (293) | 3.0% (540) | 3.4% (1162) | 0.0% (12) |
| 65-80% | 0.1% (2391) | 0.2% (612) | 0.5% (855) | 0.7% (604) | 1.1% (1085) | 2.1% (2186) | 0.0% (155) |
| 80-100% | 0.0% (2457) | 0.0% (505) | 0.0% (624) | 0.4% (465) | 0.5% (632) | 2.1% (1112) | 0.0% (828) |

### Choosing the two thresholds

The worst cell (share band at or above the guard, quoted chance below the cutoff, at least 100 cases, any of 0, 1 or 3 pickups):

| Guard \ cutoff | 0.5% | 1% | 2% | 3% | 5% |
|---|---|---|---|---|---|
| 20% | 2.5% | 4.0% | 6.1% | 7.2% | 9.6% |
| 35% | 0.4% | **1.5%** | 2.6% | 4.2% | 5.3% |
| 50% | 0.2% | 1.1% | 2.4% | 2.4% | 4.6% |
| 65% | 0.1% | 0.3% | 1.1% | 1.9% | 2.4% |

Rule: the smallest guard, then the largest cutoff at that guard, whose worst cell is at most 2%. That is **guard 35% of the period played, cutoff 1%** (worst cell 1.5%; pooled over every labelled case, 0.0% to 0.2% flipped). The 2% bar is stricter than the issue's "~5%" because `calibration.md` shows low quotes are overconfident; here the outcome is real, so the bar is on what really happened.

Out of reach (4 standard deviations): 7,717 cases across all shares, **none flipped**.

Run it again: `bun scripts/category-status-backtest.ts games.csv` (from `engine/`; about 11 minutes). It prints these tables and the choice.

## Limits

- Rosters of 13 all playing, and free agents taken from the next 250 by value: a real league's free-agent pool and bench decisions differ.
- Missed games (injuries, rest) are in the outcome but not in the quote, as in the product.
- Three pickups at most were measured. With more adds left the test still uses three.
- Measured on the standard nine only. Custom lists reuse those rules (next section); points leagues have no categories.

## Custom category lists (issue #54)

A custom list (`league.categories`, one-win or each-category) gets `matchup.category_status` with the same guard (35% of the period played), the same cutoff (1%), the same swing rule and the same free agents. No custom stat has its own back-test. Each one uses the measured rule closest to it:

| Custom stat | Rule reused | Best pickups for the side behind | Out of reach |
|---|---|---|---|
| Counting, more wins: FGM, FGA, FTM, FTA, 3PA, OREB, DREB, MIN (and PTS, REB, AST, STL, BLK, 3PM) | counting categories (PTS, REB, ...) | highest expected total over their games left | 4 SD of luck on each base stat, all pushed the same way |
| DD, TD | counting categories | highest expected count (rate x games left) | only if every game left being one is still short |
| Ratio: 3P%, A/T (and FG%, FT%) | FG% / FT% | the ones that raise the side's final ratio most | numerator up and denominator down by 4 SD each |
| Fewer wins: PF (and TO) | TO | none (a pickup only adds to it) | 4 SD, as counting |

The out-of-reach bounds move each base stat on its own instead of by their measured correlation, so they are looser than the nine-category bound: fewer categories are called out of reach, never more. The 4 SD rule itself had no flips in the back-test.

A category whose base stats the data has for no free agent cannot be tested: it is left in play, with no `reach_pct`. Gaps: counting stats in their own units, percentages in percentage points, A/T in two decimals.

## The free-agent pool (issue #48)

The candidates simulated for a pickup come from the categories that decide the matchup, not from percent rostered (`engine/src/pool.ts`, `buildPool`). The skill reads the host's free-agent list once per in-play or swing category, sorted by that stat over the last 7 or 15 days, plus once by percent rostered; the engine takes the top 15 of each category list (20 for a category the user named as a target, two per round), the top 5 by percent rostered, merges them round by round, drops duplicates, players tagged Out, players the user excluded and players with no game left, puts players with more games first within a round (for streaming: games on the days the user has an open lineup slot) and caps at 60. These numbers are the issue's, not measured: they only choose who is simulated, and the ranking of moves is still the measured change in the win chance. How the pool was built is in the JSON (`pool`), not in the answer.
