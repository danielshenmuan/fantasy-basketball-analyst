# ADR 0008: Players are valued on one weighted average of per-game stats

Status: accepted (ANA-223 and ANA-224, Daniel's decision Dec 18). Supersedes the valuation model of [ADR 0004](0004-current-form-basis.md); ADR 0004's split of tools by horizon (`pickup`, `rest_of_season`) still names which tools ask for which estimate, but both now get the same numbers.

## Context

ADR 0004 predicted each player in two steps: minutes per game, then production per minute, multiplied, with separate fitted weights for pickups and for the rest of the season, and last season faded out per stat over this season's first games (issue #211). It caught role changes, but it was hard to explain, and per-game averages already move when minutes move. A tester run on Dec 18 asked for something simpler.

## Decision

Every stat is one weighted average of per-game numbers over six sources, the same for every tool:

| Source | Weight |
|---|---|
| Last 7 days | 0.5 |
| Last 14 days | 1 |
| Last 30 days | 1 |
| This season | 1 |
| Last season | 1 |
| Two seasons ago | 0.5 |

- A source with fewer than **3 games** is left out, and so is a missing one (no last season, a rookie, no game in a window); the rest rescale to 100%. When no source has 3 games, the sources he has stand in and confidence is low.
- The windows overlap, so recent games count more: a game in the last 7 days is in four sources (weight 3.5), one 8 to 14 days ago in three (3), one 15 to 30 days ago in two (2), an older game this season in one (1).
- FG% and FT% are the weighted made shots over the weighted attempts.
- Minutes are averaged the same way and only describe the player (`basis.mpg`). The role-change flag stays as a flag on the card; it no longer drives the value.
- Rookies keep issue #212: last season's average player for the first two fantasy weeks, then that average as their "last season" source.
- Data: the snapshot's `last14` window (DATA-96). A file without it uses its `last15` window as the 14-day source, and the assumption line says so.

## Back-test and trade-off

Results are in the comments of ANA-224 (game logs 2023-24 to 2025-26, 9-category z-sum error against ADR 0004's model). This plain average at a 3-game minimum is about **2.3% worse for pickups and 10.3% worse for the rest of the season**. A 5-game minimum would cost 1.5% and 5.5%. A games-weighted version with past seasons capped at 40 games cost 1.1% and 2.3%. Daniel chose the plain average at 3 games as the simplest to explain.

## Consequences

- One basis for every tool: an add and a trade value a player the same way.
- Issue #211's fade and the 30-game cutoff for last season are gone: last season keeps weight 1 all season.
- Issue #96's substitution (an earlier season standing in for a missed one) is covered by the two-seasons-ago source; `basis.missed_season` is set when last season had fewer than 3 games and two seasons ago is used.
