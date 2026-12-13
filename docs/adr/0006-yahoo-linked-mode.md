# ADR 0006: Yahoo-linked mode is a local MCP server in the plugin

Status: accepted (Daniel approved the Yahoo API plan on 2026-12-12 and said go on 2026-12-13). Sources and rules: [docs/data-sources.md](../data-sources.md).

## Context

Every skill read Yahoo by opening league pages in the user's signed-in browser and reading their text. That is slow, needs a browser tool, and guesses at a few things: percentages-only live scores (estimated shooting), sort parameters, injury tags. Yahoo approved our app for the Fantasy Sports API on 2026-12-11 (live 2026-12-12). The API returns settings, every roster in one call, status codes, ranks, % rostered, free agents in the league, the live matchup with made and attempted shots, standings and the schedule. It has no return dates or news text. The agreement forbids storing Yahoo data, full-league stat dumps and training on it, and asks for attribution and backoff.

## Decision

- **A local stdio MCP server bundled with the plugin** (`skills/analyst/scripts/yahoo-connector.mjs`, declared in `plugin.json`). It runs on the user's machine with the user's own Yahoo sign-in, so tokens never leave it and nothing is stored on a server. Not a hosted connector: that would need our server to hold every user's token.
- **One shared reader.** The Yahoo client and parsers are a pinned copy of the site's `lib/yahoo` (fantasy-league-history), so the site, the plugin and the ownership job read Yahoo the same way. Plugin-only mapping lives in `engine/src/yahoo/map.ts`.
- **Tools answer in request shapes** (`league`, `roster`, `league_rosters`, `matchup.so_far`, `candidate_lists`, `outlook`), so the engine does not change and the skills only choose the route.
- **Page reading stays as the fallback**, in the same ladder: the connector is rung 1 for Yahoo; a failed call drops to the pages, then paste.
- **Dependency-free protocol code.** The MCP server is a small JSON-RPC loop (initialize, ping, tools/list, tools/call), tested with the official SDK client as a dev dependency only.
- **Sign-in without a web server:** OAuth out-of-band (`redirect_uri=oob`), the user pastes Yahoo's code once.
- **Status alerts** compare the user's own roster with the last check; that small state (status codes only) is the one thing kept, at most 30 days.

## Consequences

- Live scores from Yahoo carry made and attempted shots, so the matchup is exact instead of estimated.
- Each session reads settings live (2 calls) instead of trusting a saved card.
- The connector needs Yahoo app keys. Our approved app's keys stay private; other users either bring their own approved app or use the page route.
- When the site's reader changes, re-copy it into `engine/src/yahoo/vendor/` and update `VENDOR.md`.
- Fixtures are made up in Yahoo's shape. The live run on Daniel's 8 leagues (2026-12-13) found and fixed: A/T leagues get no turnovers in the live score (now worked out from assists and A/T), an undrafted league returns empty rosters (now a note), a turnovers-sorted free-agent list is players who have not played (now skipped), and two-week periods are read from the league's own schedule. Still not seen live: IL+ rules, the 3PTM/A stat id, weekly lineup deadlines, GTD/DTD codes.
