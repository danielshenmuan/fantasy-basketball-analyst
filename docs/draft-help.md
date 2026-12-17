# Draft help: method and back-test

Issue #11 (ANA-11). Decision: [ADR 0005](adr/0005-draft-help.md). Code: `engine/src/draft.ts`. Back-test: `engine/scripts/draft-backtest.ts`.

## Method

At your pick in a snake draft:

1. **Shortlist.** The best 10 available players by **Fantasy Value** (FV, [scoring-formulas.md](scoring-formulas.md) section 1): category z-scores times the fixed weights PTS/REB/AST 1.0, 3PM/BLK 0.9, STL/FG%/FT%/TO 0.7 (custom categories 1). Points leagues: fantasy points per game in the league's scoring.
2. **Finish the draft** 120 times per candidate with him on your roster. Leaguemates take one of the best 5 left by **Fantasy Ranking** (FR, section 2: FV of the squashed z minus the worst weighted category, what a ranking list shows them; points: points per game), the 1st 45% of the time down to the 5th 5% (`DEFAULT_PICK_WEIGHTS`, as in the team-check benchmark). Your later picks take one of the best 5 by FV. Every candidate sees the same random draws.
3. **Score** each finished league: your lineup (by the league's slots when every player's positions are known, else the best N) against the other teams over 150 simulated weeks at 3.4 games per player, with the measured weekly luck. One-win and points leagues: week win chance; each-category leagues: expected categories won a week.
4. **Report** each candidate's number, its gap to the best and the gap's standard error (paired by finished draft). Candidates within two standard errors of the best form the **tie group**.

Runs in about one second for 10 candidates. Rookies (no NBA line) are not valued; a drafted one counts as a replacement-level player.

## Back-test

The numbers below are from 2026-12-10, before Fantasy Value and Fantasy Ranking (issue #127): there "measured" meant the then measured weights (REB 1.00 ... STL 0.55) and "plain" equal weights. FV's fixed table was rounded from those measured weights. Re-run the script for current numbers. Open decision (Daniel, 2026-12-16, issue #11): whether the simulated leaguemates draft by Fantasy Ranking (today) or Fantasy Value. In a separate back-test (6 teams by one list, 6 by the other) FR as a draft list scored 7.5 points of matchup win rate below FV, which supports FV for your own picks; it says nothing yet about how real drafters pick.

`bun scripts/draft-backtest.ts <snapshot.json> 48 [points]`. For each season pair (Y, Y+1) in the bundled data: players valued as on opening night of Y+1 (seasons up to Y only). 48 twelve-team, 13-spot leagues per pair; eleven leaguemates take one of the best 5 by plain value; the twelfth team (a different seat each league) drafts by one of three methods with the same random draws:

- **plain**: the best available by plain value;
- **measured**: the best available by measured value (the shortlist's first name);
- **help**: draft help's top choice (8 candidates, 40 finished drafts, 80 weeks per pick: lighter than the live default).

Each finished league is scored on what players really did in Y+1 (per-game lines, games played as a share of the team's games): the team against its eleven leaguemates over 2,000 simulated weeks. Week win chance, mean ± standard error over the 48 leagues.

**Head-to-head nine categories (one win):**

| Values on → scored on | plain | measured | help | help − plain | help − measured |
|---|---|---|---|---|---|
| 2023-24 → 2024-25 | 49.1% | 67.1% | 73.6% | +24.5 ± 3.1 | +6.5 ± 1.9 |
| 2024-25 → 2025-26 | 53.9% | 78.7% | 77.7% | +23.8 ± 3.4 | −1.0 ± 2.7 |
| 2025-26 → 2026-27 (23 games so far) | 53.8% | 72.4% | 73.9% | +20.1 ± 3.3 | +1.5 ± 2.5 |

**Head-to-head points (Yahoo default scoring):**

| Values on → scored on | plain (points per game) | help | help − plain |
|---|---|---|---|
| 2023-24 → 2024-25 | 52.3% | 54.7% | +2.4 ± 1.8 |
| 2024-25 → 2025-26 | 52.5% | 50.6% | −1.9 ± 1.9 |
| 2025-26 → 2026-27 | 49.2% | 54.7% | +5.4 ± 2.8 |

## What it shows

- **Category leagues: ships.** Draft help beats plain ranking by 20 to 25 points of week win chance in all three seasons, far outside the noise. Most of the gain is the measured weights (the shortlist's first name alone gets +18 to +25); the per-pick simulation adds about +2 on average (+6.5, −1.0, +1.5), clearly only in the first pair. It is kept because it also handles category balance, slot fit and the tie group, which a single ranking cannot show.
- **Points leagues: no proven gain.** +2.0 on average, inside the noise. In points, value is close to additive, so the best points per game is already nearly the best pick. The output says so; the ranking is still useful as the points-per-game shortlist with the tie group.

## Limits

- **The back-test is kind to the method.** Its leaguemates draft by our own plain value, which is also how the simulation models them. Real drafters follow host rankings and ADP, so real gains will be smaller. A real-draft check waits for the next season's drafts (issue #11).
- Three season pairs from one bundled data file; the 2025-26 → 2026-27 pair scores on 23 games.
- All 13 roster spots count in the back-test's weeks (no bench), and every player's games are 3.4 a week times his share of games played. No positions.
- Future injuries are in the scoring (games played) but not in the values; rookies are absent from every method.
