# Glossary

Terms used in the engine, skills and docs. Plain meanings; the method lives in [docs/matchup-simulation.md](docs/matchup-simulation.md).

- **League card**: plain text (and optional JSON at `~/.fantasy-analyst/<league>.json`) holding a league's settings: host, teams, slots, categories, add limit, playoffs, tiebreakers. The roster is never saved.
- **Category**: one scored stat in a head-to-head league. A *counting* category is a total (PTS, REB, DD); a *ratio* is made over attempted (FG%, FT%) or one stat over another (A/T); a *lower-is-better* category is won by the smaller total (TO, PF).
- **Base stat**: a stat luck is modelled on (made and attempted shots, OREB, DREB, AST, STL, BLK, TO, PF, MIN, DD, TD). Combined categories (PTS, REB, A/T, the percentages) are computed from base stats.
- **Week win**: winning more than half of the league's categories in a head-to-head week. A tie is reported separately and counts only where the league card says it does.
- **Luck**: the measured week-to-week spread of a stat after game counts are removed. Never guessed; a category without a measured luck is not supported.
- **Games basis**: how many games of history an estimate rests on (shown as `add_games_basis`).
- **Few games this season**: once teams have played 5 games, a player with fewer, valued mostly on last season. His confidence is low; a trade flags him (`low_confidence`) and the offer search lists his swap apart instead of as an offer.
- **Lineup**: the players who count in a week. With a number of starters: the best N by internal value. With **slots** (PG, SG, G, SF, PF, F, C, UTIL): the best-valued players who can all be seated, each in a slot he is eligible for (G takes PG or SG, F takes SF or PF, UTIL takes anyone); the user's own lineup is used when given, and the best fit is a recommendation.
- **Slots**: the league's starting lineup positions as the host lists them. Bench and injured-list slots are not lineup slots. A player with no positions given can fill UTIL only.
- **Adds left / IL**: the weekly add limit still unused, and the injured-list slots with the statuses the league lets into them. An add needs no drop while a roster spot is open; a player the league lets into IL moves there and frees his spot.
- **Scenario**: the user's assumption that a player is out, or back on a day. Always labelled an assumption. After a return the first 3 games count at 80% (assumed, not measured).
- **Matchup period**: the days one head-to-head matchup covers. Usually a Monday-to-Sunday week; the host merges two NBA weeks into one 14-day period for the NBA Cup knockout week and the All-Star week. The whole period is one matchup: its games, share left and luck (scaled by 1 / sqrt(weeks), measured).
- **TBD slots**: schedule places for an NBA Cup knockout game whose teams are not known yet. They count for nobody until the source names the teams, and the matchup, waiver and trade output warn while a week has any. The **NBA Cup final** is left out of the schedule entirely: it does not count toward regular-season stats, so fantasy leagues do not score it (issue #8).
- **Daily lineup**: with a daily lock, each remaining day's lineup is the best fit among players whose teams play that day. Streaming = adding a player for the rest of the week.
- **Outlook**: the rest of the season played out many times from each week's win chance, with standings and the playoff bracket applied; the roster is held as it stands.
- **Snapshot**: the nightly public file (`snapshot.json`) of per-game averages, teams and the four-week schedule that the skills read.
- **Typical opponent**: a team from a simulated snake draft of a league of the same size and category list.
- **Fantasy Value (FV)**: a player's value in every analysis (matchups, team check, trades, waivers, lineups, draft help): his nine category z-scores times one fixed weights table (PTS/REB/AST 1.0, 3PM/BLK 0.9, STL/FG%/FT%/TO 0.7; FG% and FT% as attempts-weighted impact; turnovers negated) against the league's rosterable pool, blended between seasons. As `z_score` on each game row it is the FV of that game's line. Never used to rank players. Formula: [docs/scoring-formulas.md](docs/scoring-formulas.md), ADR 0006.
- **Fantasy Ranking (FR)**: Fantasy Value minus the worst weighted category ("Minus 1"), on the games inside a window only (no last-season blend). Stored nightly as average and total lists for 1D, 7D, 14D, 30D and Season (`rankings.json`, BigQuery `nba_data.player_rankings`); Season needs 5 games, the rest 1.
- **Social score**: the old fixed-constant fantasy score with steals, blocks and threes at half weight; ranks the 爆氣榜 and every social post. Internal only.
- **Cold score**: the score that ranks the 爆胎榜: assists, steals, blocks and threes count less, FG% (x1.5), turnovers (-0.5) and fouls above 3 count more. Players with a standout stat (15+ points, 8+ rebounds or 6+ assists) are left out.
- **Draft candidate**: at your pick in a snake draft, one of the best available players by Fantasy Value (default 10) that draft help scores by finishing the rest of the draft with him on your roster (ADR 0005). Simulated leaguemates pick by Fantasy Ranking.
