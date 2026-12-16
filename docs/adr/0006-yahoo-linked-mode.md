# ADR 0006: Yahoo-linked mode is a local MCP server in the plugin

Status: accepted (Daniel approved the Yahoo API plan on 2026-12-12 and said go on 2026-12-13). Sources and rules: [docs/data-sources.md](../data-sources.md).

## Context

Every skill read Yahoo by opening league pages in the user's signed-in browser and reading their text. That is slow, needs a browser tool, and guesses at a few things: percentages-only live scores (estimated shooting), sort parameters, injury tags. Yahoo approved our app for the Fantasy Sports API on 2026-12-11 (live 2026-12-12). The API returns settings, every roster in one call, status codes, ranks, % rostered, free agents in the league, the live matchup with made and attempted shots, standings and the schedule. It has no return dates or news text. The agreement forbids storing Yahoo data, full-league stat dumps and training on it, and asks for attribution and backoff.

## Decision

- **A local stdio MCP server bundled with the plugin** (`skills/analyst/scripts/yahoo-connector.mjs`, declared in `plugin.json`). It runs on the user's machine with the user's own Yahoo sign-in, so tokens are kept only there. Not a hosted connector: that would need our server to hold every user's token.
- **Sign-in through the League History site** (Daniel, 2026-12-13, chosen over shipping our keys in the plugin or "bring your own app"): the site holds our approved app's secret and only swaps a sign-in code for a token, or refreshes one. It stores and logs nothing. Users with their own approved app can set its keys instead.
- **One shared reader.** The Yahoo client and parsers are a pinned copy of the site's `lib/yahoo` (fantasy-league-history), so the site, the plugin and the ownership job read Yahoo the same way. Plugin-only mapping lives in `engine/src/yahoo/map.ts`.
- **Tools answer in request shapes** (`league`, `roster`, `league_rosters`, `matchup.so_far`, `candidate_lists`, `outlook`), so the engine does not change and the skills only choose the route.
- **Page reading stays as the fallback**, in the same ladder: the connector is rung 1 for Yahoo; a failed call drops to the pages, then paste.
- **Dependency-free protocol code.** The MCP server is a small JSON-RPC loop (initialize, ping, tools/list, tools/call), tested with the official SDK client as a dev dependency only.
- **Sign-in by pasted code:** the user approves on Yahoo once and pastes the code the site (or, with own keys, Yahoo) shows. Amended Dec 13 (ANA-152): through the site on the user's own computer, the page hands the code to a one-time 127.0.0.1 listener instead, so nothing is pasted; pasting stays the fallback.
- **Status alerts** compare the user's own roster with the last check; that small state (status codes only) is the one thing kept, at most 30 days.

## Consequences

- Live scores from Yahoo carry made and attempted shots, so the matchup is exact instead of estimated.
- Each session reads settings live (2 calls) instead of trusting a saved card.
- Every plugin user can use the API through the site's sign-in; our secret stays on the site. The site's exchange routes are a dependency: if they are down, sign-in and refresh fail and the skills read the pages.
- When the site's reader changes, re-copy it into `engine/src/yahoo/vendor/` and update `VENDOR.md`.
- Fixtures are made up in Yahoo's shape. The live run on Daniel's 8 leagues (2026-12-13) found and fixed: A/T leagues get no turnovers in the live score (now worked out from assists and A/T), an undrafted league returns empty rosters (now a note), a turnovers-sorted free-agent list is players who have not played (now skipped), and two-week periods are read from the league's own schedule. Still not seen live: IL+ rules, the 3PTM/A stat id, weekly lineup deadlines, GTD/DTD codes.
- **Analysis in code, not through the model (issue #168, Daniel's rule).** Data from Yahoo must not pass through Claude on its way to the calculator: a model that retypes a roster can drop a field (a run once lost every opponent position, so a 48-game opponent counted 14 games with no warning). `yahoo_analyze_matchup` reads both teams, each side's real set lineup per day, the live score and games left, builds the request and runs the same calculator in-process; Claude passes only the question and what the user alone knows, then explains the result. The calculator also refuses a matchup with named slots when any active player has no positions (`positions_missing`). A coming day whose lineup only copies the day before counts as not set (Yahoo shows unset days that way) and uses the best lineup. Cards are returned as HTML, never written to files, because Yahoo's terms do not allow storing its data. Pasted and ESPN rosters still go through the request by hand. Team check, waiver, trade and outlook follow the same path next. `yahoo_analyze_trade` (issue #174) does the same for trades: every roster in one call, Yahoo ranks for both sides, the roto standings, the partner found from the players named. `yahoo_analyze_outlook` (issue #175) does the same for the outlook: record, standings, remaining opponents' rosters, playoffs, live score and the season's schedule, a move by names with each player read from Yahoo.
