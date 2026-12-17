# ADR 0005: Draft help measures each pick by finishing the draft

Status: accepted (issue #11, ANA-11, Daniel approved the plan on 2026-12-10). Method and back-test: [docs/draft-help.md](../draft-help.md). Since 2026-12-10 the values below were replaced by Fantasy Value and Fantasy Ranking (ADR 0006: shortlist and your own picks by FV, leaguemates by FR); where this ADR says "measured" or "plain" value, read FV and FR. Leaguemates by FR or FV is still open (issue #11).

## Context

Issue #11 asked for draft help whose method is measured, not judgment, and agreed before building. The design questions settled in the issue: live snake-draft help one pick at a time; each candidate measured by re-simulating the roster; positions from the host; simulated opponents draft by measured value; no ADP; roto designed separately. A ranking backtest (Dec 2026) then found that our equal-weight z-scores overvalue low-volume specialists and that weighting categories by measured skill versus luck drafts better head-to-head teams.

## Decision

- **Scope:** snake drafts in head-to-head category leagues (any supported list) and head-to-head points leagues. Not roto, auction, keepers or mock drafts.
- **Shortlist by measured value.** Category leagues weight each category by `spread / sqrt(spread² + weekly luck²)`, from the league baseline and the engine's measured luck; points leagues use points per game. No "Minus 1" (dropping a player's worst category): it added nothing in the ranking backtest.
- **Per-pick simulation.** For each of the 10 shortlisted players, finish the draft 120 times with him on your roster (leaguemates by plain value, the nightly rankings' method; your later picks by measured value; the same random draws for every candidate), then play 150 weeks of the finished league. The answer is each candidate's season-long week win chance (expected categories won in each-category leagues), its gap to the best with the noise, and the tie group.
- **Proof before shipping:** a back-test on three past season pairs. Category leagues pass (+20 to +25 week-win points over plain ranking, every season). Points leagues show no clear gain (+2 ± 1.3) and the output says so.
- Leaguemates in the simulation draft by plain value, not measured value as the issue notes first said: real drafters follow rankings like the nightly table, not our weights.

## Consequences

- One request shape (`draft` in the analyze request), one skill (`skills/draft`), one second per answer.
- The real check is a real draft; that waits for the next season (issue #11 stays open until then).
- `rankings.json` (nba_api) stays the plain-value table; draft help computes measured values itself from the snapshot.
