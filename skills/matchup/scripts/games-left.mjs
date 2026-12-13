#!/usr/bin/env node
// Games each NBA team still plays between two dates (inclusive), from the public ESPN scoreboard.
// Usage: node games-left.mjs 2026-11-24 2026-11-29   ->   {"from":"...","to":"...","games":{"ATL":2,...}}
// When today (US Eastern) is in the range, also "today":{"date":"...","state":"not_started"|"in_progress"|"final"|"no_games"}
// (issue #140: "final" only when every game today has ended).
// Team codes match the analyst's data file (GSW, NYK, NOP, SAS, UTA, WAS ...).
const FIX = { WSH: "WAS", NY: "NYK", GS: "GSW", NO: "NOP", SA: "SAS", UTAH: "UTA" };
const [from, to] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? "")) {
  console.error("usage: node games-left.mjs YYYY-MM-DD YYYY-MM-DD");
  process.exit(1);
}
const games = {};
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
let todayState;
for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
  const day = d.toISOString().slice(0, 10).replaceAll("-", "");
  const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${day}`);
  if (!res.ok) { console.error(`schedule request failed for ${day}: ${res.status}`); process.exit(2); }
  const { events = [] } = await res.json();
  if (d.toISOString().slice(0, 10) === today) {
    const st = events.map((e) => e.status?.type?.state);
    todayState = st.length === 0 ? "no_games" : st.every((x) => x === "post") ? "final" : st.every((x) => x === "pre") ? "not_started" : "in_progress";
  }
  for (const e of events)
    for (const c of e.competitions?.[0]?.competitors ?? []) {
      const t = FIX[c.team.abbreviation] ?? c.team.abbreviation;
      games[t] = (games[t] ?? 0) + 1;
    }
}
console.log(JSON.stringify({ from, to, games, ...(todayState ? { today: { date: today, state: todayState } } : {}) }));
