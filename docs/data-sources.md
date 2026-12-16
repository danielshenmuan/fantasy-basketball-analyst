# Data sources

Where every input to the analyst comes from, and the rules each source comes with. As of 2026-12-13.

| Source | What it gives | How it is read | Kept? |
|---|---|---|---|
| Nightly snapshot (nba_api pipeline, public NBA box scores) | Player per-game averages, NBA teams, the four-week NBA schedule | `snapshot.json` from `gs://fantasy-survivors-analyst-data` (bundled copy in `skills/team-check/data/` as a fallback) | Public file; no Yahoo data in it |
| Yahoo Fantasy API (Yahoo-linked mode) | The user's leagues, settings, rosters, status codes, Yahoo ranks, % rostered, free agents, the live matchup score, standings, schedule | The plugin's Yahoo connector (`yahoo_*` tools), live, with the user's own Yahoo sign-in | No: see the rules below |
| Yahoo pages in the user's browser | The same items, plus expected return dates and news on player pages | Claude in Chrome or the built-in browser, read-only (`skills/analyst/reading-a-league.md`) | No |
| ESPN fantasy endpoints | ESPN leagues: settings, rosters, matchup, free agents | The user's signed-in ESPN tab (`reading-a-league.md`) | No |
| The user | Pasted pages, screenshots, return dates from the news, stated punts | Chat | The league card keeps only settings and stated choices |

The engine never sees where a roster came from: every route produces the same request (`engine/src/analyze.ts`). Rankings, weights and backtests use the nightly snapshot only, never Yahoo data.

## Yahoo-linked mode

The plugin ships an MCP server, `skills/analyst/scripts/yahoo-connector.mjs` (source `engine/src/yahoo/`, built by `bun run build`), declared in `.claude-plugin/plugin.json` as the `yahoo-league-reader` server. Design: [ADR 0006](adr/0006-yahoo-linked-mode.md).

- **Reader.** `engine/src/yahoo/vendor/` is a pinned copy of the shared reader from fantasy-league-history (`lib/yahoo/client.ts` and `reader.ts`; commit in `vendor/VENDOR.md`). `engine/src/yahoo/map.ts` turns its output into request shapes; `tools.ts` holds the tools; `server.ts` speaks MCP over stdio.
- **Sign-in through the site (default).** Our approved app's secret stays on the League History site. `yahoo_sign_in` links to the site's `/api/plugin/yahoo/start`, which sends the user to Yahoo (scope `fspt-r`, read) and then shows a code. On the user's own computer (ANA-152, WEB-16) the link carries `port` and a random `n`, and the page hands the code to the plugin's one-time listener on `127.0.0.1:<port>` by itself (the loopback pattern, RFC 8252; it accepts only the matching `n`, answers once, closes within 30 minutes; `FANTASY_ANALYST_YAHOO_LOOPBACK=off` turns it off). Otherwise the user pastes it. `yahoo_finish_sign_in` posts the code to the site's `/api/plugin/yahoo/token`, and later refreshes go to `/api/plugin/yahoo/refresh`. The site stores and logs nothing (Daniel's decision, 2026-12-13). `FANTASY_ANALYST_YAHOO_BROKER` moves the site or turns it off (`off`). Source: `engine/src/yahoo/broker.ts`.
- **Own app keys (optional).** Someone with their own approved Yahoo app sets it in the plugin's options (`yahoo_client_id`, and `yahoo_client_secret`, kept in Claude Code's credential store), or `YAHOO_CLIENT_ID` / `YAHOO_CLIENT_SECRET`, or `~/.fantasy-analyst/yahoo-app.json`; sign-in then uses Yahoo's out-of-band code directly. Never committed.
- **Token.** Saved to `~/.fantasy-analyst/yahoo-token.json` (mode 600) on the user's computer. `YAHOO_OAUTH2_FILE` may point at an existing token file instead (read only, never written; needs own keys). `yahoo_sign_out` deletes it.
- **Calls.** At most 1 a second; HTTP 999, 429 and 5xx back off 2 s, 4 s, 8 s (or `Retry-After`) and retry. A team check is about 5 calls (7 in roto), a matchup 2, a waiver read 1 per category list, the outlook 5.
- **Statuses.** O is OUT; INJ the injured list; SUSP and NA as they are; Q, GTD, DTD and any new code are questionable (a game-time decision). The IL slot comes from the roster's selected position. Seen live (Dec 13, 8 current and 7 past leagues): O, Q, GTD, INJ, NA.
- **Days and windows (checked live Dec 13).** Yahoo's day turns over on Pacific time, so roster reads send today's US Eastern date (issue #141). `sort_type=lastweek` / `lastmonth` are the 7 / 30 days through yesterday, not fantasy weeks or calendar months (issue #142). A matchup's total equals the sum of its days (`stats;type=date`), so the live score without today is exact (issue #140).
- **Past seasons.** A league's weeks come from its own game (`/game/{game_key}/game_weeks`, issue #146). Live-read formats: points (stat modifiers, negative weights, DD/TD), roto (totals with made/attempted), IL+ (counted in `il_slots`), 3PT% (3PTM/A), A/T.
- **Not in the API:** expected return dates, news text (only a "recent notes" flag), projections, league-specific % rostered (Yahoo-wide only). Return dates still come from Yahoo player pages or the user.

### Rules (Yahoo API agreement, with Daniel's decisions of 2026-12-12)

- **Shown only to the user, in their chat.** No Yahoo numbers in social posts or public files; social posts show no ownership numbers.
- **Not stored.** The connector caches nothing. The league card in Yahoo-linked mode keeps the league and team keys and the user's own choices; settings are read live each session. AI answers that contain Yahoo data are not kept past 30 days. The only Yahoo-derived file is the status-alert state: the user's own players' status codes from the last check, replaced after 30 days.
- **No full-league stat dumps.** Other teams' rosters carry names, IL and injury tags only. Stats appear only for the two sides of the user's own matchup and, in roto, each team's season totals the roto analysis needs.
- **Never train or tune on Yahoo data.** Rankings, weights and backtests use the nightly snapshot.
- **Personal data.** Managers' email addresses are removed the moment a response is parsed and never logged; errors never echo tokens.
- **Attribution.** Every tool result carries "Fantasy data provided by Yahoo Fantasy", and the skills end each answer that used it with that line.
- **Yahoo can end access at any time.** Every skill falls back to the page route, then pasted text.

The nightly Yahoo ownership job (Yahoo-wide % rostered stored next to ESPN) lives in nba_api and is documented there (`docs/DATA-SOURCES.md`); the analyst does not read it.
