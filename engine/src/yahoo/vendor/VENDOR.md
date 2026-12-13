# Vendored Yahoo reader

`client.ts` and `reader.ts` are copied unchanged from danielshenmuan/fantasy-league-history `lib/yahoo/`: `client.ts` at
`67520f515d4792936fff7709b6fd92950ee1c67f`, `reader.ts` at `e5ebac3f07c62c03f8920841b7409a110f787579` (league-history PR 5, the
shared Yahoo reader). Do not edit them here: fix upstream, copy again and update the commits above. Plugin-only mapping belongs in
`../map.ts` (it parses matchups and roto totals from the raw response, so it keeps made/attempted pairs for the engine's keys).
