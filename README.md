# fantasy-basketball-analyst

A free, open-source fantasy basketball analyst for AI agents (ChatGPT, Claude, and others).

It turns your league's rosters into plain answers: where your team is strong and weak in each category, who to pick up, and what trades make sense. Your agent reads your league; this project supplies the numbers and the method.

**Status (2026-12-18):** works for head-to-head category, head-to-head points and roto leagues. The engine, the data file (published nightly) and eight read-only skills exist as one Claude plugin, including draft help for snake drafts (back-tested on past seasons; not yet used in a real draft). To try the plugin: `/plugin marketplace add danielshenmuan/fantasy-basketball-analyst`, then install `fantasy-basketball-analyst`. It needs [Node.js](https://nodejs.org) 18 or newer (the LTS version), which Claude Code's own installer does not include: the calculator and the Yahoo sign-in run on it. A hosted connector for ChatGPT and Claude on the web runs on the League History site (`/api/mcp`, steps at `/connect`); it is deployed and awaiting its first live test (issue #144).

**Picking up the work:** start with [docs/handoff-2026-12-18.md](docs/handoff-2026-12-18.md) (rules, decisions, open work in order).

## Supported league formats

- **Head-to-head categories.** The standard nine (PTS, REB, AST, STL, BLK, 3PM, FG%, FT%, TO) or any list of box-score categories: MIN, FGM, FGA, FG%, FTM, FTA, FT%, 3PM, 3PA, 3P%, PTS, REB, OREB, DREB, AST, STL, BLK, TO, PF, A/T, double-doubles and triple-doubles. Any other category is refused by name. Ties are reported as ties.
- **Head-to-head points.** The league's own stat weights, including missed shots. Technical fouls, flagrant fouls, ejections and quadruple-doubles are not tracked: they are left out and the output says `NOT SCORED` (about 0.4% of a typical week's points).
- **Roto** (season-long rotisserie). Expected final roto points and the chance of each finishing place for the rest of the season. No weekly matchup or outlook, since roto has no weekly winner.

## What each skill does

- **`analyst`**: the single entry point. Reads your saved league card, asks at most one question, and runs the right skill below.
- **`setup`**: reads your league (Yahoo, live through the optional Yahoo connector or from its pages; ESPN; or pasted text), confirms the settings and roster with you, runs a first team check and saves a league card.
- **`team-check`**: where your team is strong or weak. When the other teams' rosters can be read (always in one-call Yahoo mode), each category is ranked against your real leaguemates as an average week with its unit (for example "assists 2nd of 12 at 132.0 a week"), every player counted, bench and injured included from their return date. Only when rosters can't be read does it fall back to percentiles against simulated leagues of your size. In a points league: where your expected week points sit. In roto: expected final points and finishing chances.
- **`matchup`**: this week against your real opponent, counting each player's real games from the NBA schedule. Win, tie and loss chances for the week and each category. Handles a week already under way, lineup slots, injury scenarios, and daily lineups and streaming in daily-lock leagues.
- **`waiver`**: ranks each pickup (with its best drop) by how much it changes this week's matchup against your real opponent (each category's win chance before → after), or in roto your expected final points. Drops are checked against the leaguemates' real rosters; the only cost of a pickup is the drop (it never advises saving an add). Respects your add limit, IL slots and open slots on set-lineup days, and lists anything skipped for time.
- **`trade`**: scores a trade by how it changes your average week over the rest of the regular season, from next week, against the league's real teams (and the other team's, when their roster is known); whether they would accept leans on Yahoo % rostered more than on our rank. It can search offers (one-for-one or packages, or for selling a named player; with a stated punt, ranked by your kept categories). In roto: the change in expected final points for both sides.
- **`outlook`**: rest of season and playoffs for head-to-head leagues. Projected wins, playoff chance, seed chances and title chance, and how a move changes them.
- **`draft`**: live snake-draft help for head-to-head category and points leagues. At your pick, ranks the best available players by how much each raises your season-long week win chance, measured by finishing the rest of the draft many times with each one on your roster. See [docs/draft-help.md](docs/draft-help.md).

Every number is measured: a move's value is the difference between two simulations. The skills add no advice that was not measured.

Injured players: a Doubtful player is never recommended, a Questionable one only with the risk stated. In this week's matchup only, a rostered Questionable player counts at 50% and a Doubtful one at 0%. OUT and IL players count from their return date (one you give, else ESPN's published date, labelled "ESPN return date"; Yahoo gives none), with a short ramp-up. ESPN's injury report is refreshed nightly and twice on game days (afternoon and about an hour before the first game); Yahoo's live status wins whenever the call read it. Early in a season, last season's numbers fade out per stat on a fixed schedule; rookies count as last season's average player for two weeks, then fade in. Details: [docs/scoring-formulas.md](docs/scoring-formulas.md) and [docs/recent-form.md](docs/recent-form.md).

There are two player numbers. **Fantasy Value** (category z-scores times one fixed weight table) is used in every analysis. **Fantasy Ranking** (Fantasy Value with each category z above 1 squashed to 1 + ln z, minus the player's worst category) orders the ranking lists. Both are defined in [docs/scoring-formulas.md](docs/scoring-formulas.md), and no other method exists in the code.

## Limits, stated plainly

- **Win chances in the tails are too confident.** In a back-test on 2025-26, a quoted 90-100% won about 81% and a quoted 80-90% about 70%. Close calls (40-60%) are fine. The cause is games missed to injury and rest, which the engine does not model. See [docs/calibration.md](docs/calibration.md).
- **Roto is checked on simulated leagues only**, not a real roto league. The highest first-place chances are overconfident. See [docs/roto-method.md](docs/roto-method.md).
- **Not modelled:** future injuries, the opponent's moves, and (in roto) bench and daily lineup limits, games-played caps and positions.

## Not built yet

- **Draft help for roto, auction and keeper drafts.** Snake drafts in head-to-head leagues only (ADR 0005). Draft help has not yet been used in a real draft; that check waits for the next season's drafts (issue #11).
- **The new player value model** (ANA-223 + ANA-224): simple weighted per-game averages over 7 days, 14 days, 30 days, season, last season and two seasons ago. Decided, not built; needs the nightly snapshot change DATA-96 first.

NBA Cup knockout games whose teams are still TBD are filled in once a source names the teams; until then the output warns (`schedule_incomplete`, issue #8, closed).

## Layout

- `engine/`: TypeScript engine with tests. `bun test` runs them; `bun run build` writes the single-file script `skills/team-check/scripts/analyze.mjs` (dependency-free, runs on Node). It holds league baselines, the simulated-league benchmark, the weekly matchup simulation for any category list and points, the roto projection, move scoring and the season outlook.
- `skills/`: the agent skills, packaged as one Claude plugin (`.claude-plugin/`). `analyst/reading-a-league.md` is the shared guide for reading a league automatically (Yahoo pages, ESPN data endpoints, and the fallback ladder down to pasted text).
- `engine/src/yahoo/`: the Yahoo connector (Yahoo-linked mode), an MCP server bundled as `skills/analyst/scripts/yahoo-connector.mjs`. It reads your Yahoo leagues live with your own Yahoo sign-in. Where every input comes from, and Yahoo's rules: [docs/data-sources.md](docs/data-sources.md).
- `docs/`: how it works and how well. [matchup-simulation.md](docs/matchup-simulation.md) (the weekly model, any category list, points, live score, daily vs weekly), [calibration.md](docs/calibration.md), [daily-vs-weekly.md](docs/daily-vs-weekly.md), [team-check-bands.md](docs/team-check-bands.md), [roto-method.md](docs/roto-method.md), and design decisions in `docs/adr/`.

## Data

Player numbers are computed from public box-score statistics and published nightly as one small file of per-season averages, each player's team and a four-week NBA schedule: `https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json`. League baselines are computed from it at run time because they depend on your league size. A second nightly file, `https://storage.googleapis.com/fantasy-survivors-analyst-data/rankings.json`, holds the Fantasy Ranking lists (average and total; last day, 7, 14, 30 days and season). Raw game logs are not redistributed. A copy is bundled in `skills/team-check/data/snapshot.json` as an offline fallback; refresh it with `curl -o skills/team-check/data/snapshot.json <the URL above>`.

## Yahoo-linked mode (optional)

The first time, the analyst gives you a Yahoo link: sign in and approve read-only Fantasy Sports access. On your own computer it then connects by itself; elsewhere (or if it doesn't), paste back the code shown. The League History site swaps that code for your sign-in and keeps nothing; your sign-in stays on your computer. (With your own approved Yahoo app you can enter its keys in the plugin's options instead.) After that every skill reads your Yahoo leagues through the API (exact live scores, status codes, Yahoo ranks and % rostered, free agents in your league) and falls back to reading Yahoo pages when it can't. Nothing from Yahoo is stored. Fantasy data provided by Yahoo Fantasy. Details: [docs/data-sources.md](docs/data-sources.md).

## License

MIT. See [LICENSE](LICENSE).
