/**
 * Writes the daily lineup card and the roto trade and waiver card samples in docs/cards: a request and the rendered card page,
 * for a one-week daily-lock matchup (with a lineup already set on the site for its first day, a player on IL and one out under
 * the user's scenario), a two-week matchup period, and a roto trade and roto waiver in the 10-team roto league of the team-check
 * sample. Rosters are drafted from the snapshot (best by points + rebounds + assists, snake order), so the names are real.
 *
 * Run:  bun scripts/lineup-roto-card-samples.ts snapshot.json
 * Snapshot: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { renderLineupCard, type LineupCard } from "../src/card-lineup";
import { renderRotoTradeCard, renderRotoWaiverCard, type RotoTradeCard, type RotoWaiverCard } from "../src/card-roto";
import { addDays } from "../src/availability";
import type { Snapshot } from "../src/snapshot";

const snapshot = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Snapshot;
const out = new URL("../../docs/cards/", import.meta.url).pathname;
const asOf = snapshot.generated_at.slice(0, 10);
const latest = (p: Snapshot["players"][number]) => p.seasons[p.seasons.length - 1]!;
const pool = snapshot.players
  .filter((p) => latest(p).gp >= 10)
  .sort((a, b) => { const x = latest(a).averages, y = latest(b).averages; return y.pts + y.reb + y.ast - (x.pts + x.reb + x.ast); });

function draft(teams: number, spots: number): string[][] {
  const rosters: string[][] = Array.from({ length: teams }, () => []);
  let i = 0;
  for (let r = 0; r < spots; r++)
    for (let k = 0; k < teams; k++) rosters[r % 2 === 0 ? k : teams - 1 - k]!.push(pool[i++]!.name);
  return rosters;
}

function page(name: string, title: string, input: AnalyzeInput, html: string, card: unknown) {
  writeFileSync(`${out}${name}-request.json`, JSON.stringify(input) + "\n");
  writeFileSync(`${out}${name}.html`,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{margin:0;padding:24px;background:#fafaf8}@media (prefers-color-scheme:dark){body{background:#141413}}</style></head><body>\n` +
    html + "\n</body></html>\n");
  console.log(name, JSON.stringify(card));
}
const lineup = (name: string, title: string, input: AnalyzeInput) => {
  const card = (analyzeLeague(input, snapshot) as { matchup: { lineup_card: LineupCard } }).matchup.lineup_card;
  page(name, title, input, renderLineupCard(card), card);
};

// Daily lineups: the matchup two weeks out in a 12-team daily-lock league, 10 counted slots.
const twelve = draft(12, 13);
const mine = twelve[7]!, theirs = twelve[4]!;
const monday = addDays(asOf, 7 - ((new Date(asOf + "T00:00:00Z").getUTCDay() + 6) % 7));
const week2 = addDays(monday, 7);
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const };
const roster = mine.map((name, i) => (i === 12 ? { name, status: "IL" } : { name }));
const firstTen = mine.slice(0, 10);
lineup("lineup-week-sample", "Daily lineup card sample: one week", {
  league, as_of: asOf, team_name: "Downtown Splash", roster,
  matchup: {
    week_start: week2, lineup_slots: 10, opponent: theirs.map((name) => ({ name })), opponent_name: "Pick and Roll Call", week_label: "Week 9",
    scenarios: [{ name: mine[3]!, out_until: addDays(week2, 2) }],
    daily: { set_lineup: [{ date: week2, starters: firstTen }] },
  },
});
// A two-week matchup period (the NBA Cup knockout week and the week after), as the league card lists it.
const end = addDays(monday, 13);
lineup("lineup-period-sample", "Daily lineup card sample: two-week matchup period", {
  league: { ...league, matchup_periods: [{ start: monday, end }] }, as_of: asOf, team_name: "Downtown Splash", roster: mine.map((name) => ({ name })),
  matchup: { week_start: monday, lineup_slots: 10, opponent: theirs.map((name) => ({ name })), opponent_name: "Pick and Roll Call", week_label: "Weeks 8 and 9", daily: {} },
});

// Roto: the 10-team league of the team-check sample (season totals so far from each roster's averages over 20 games).
const NINE = ["Points", "Rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Field goal percentage", "Free throw percentage", "Turnovers"];
const ten = draft(10, 13);
const byName = new Map(pool.map((p) => [p.name, latest(p).averages]));
const totals = (names: string[]) => {
  const s = (f: (a: Snapshot["players"][number]["seasons"][number]["averages"]) => number) => Math.round(names.reduce((t, n) => t + 20 * f(byName.get(n)!), 0));
  return { Points: s((a) => a.pts), Rebounds: s((a) => a.reb), Assists: s((a) => a.ast), Steals: s((a) => a.stl), Blocks: s((a) => a.blk), "3-pointers made": s((a) => a.fg3m), Turnovers: s((a) => a.turnovers),
    FGM: s((a) => a.fga * a.fg_pct), FGA: s((a) => a.fga), FTM: s((a) => a.fta * a.ft_pct), FTA: s((a) => a.fta) };
};
const NAMES = ["Pick and Roll Call", "Downtown Dribblers", "Glass Cleaners", "Fast Break Fund", "Splash Zone", "Paint Protectors", "Bench Mob", "Triple Threat", "Full Court Press", "And One"];
const roto = {
  league: { teams: 10, roster_spots: 13, format: "roto" as const, categories: NINE,
    standings: ten.map((r, i) => ({ team: NAMES[i]!, ...(i === 2 ? { me: true } : { roster: r.map((name) => ({ name })) }), totals: totals(r) })) },
  as_of: asOf, team_name: "Glass Cleaners", roster: ten[2]!.map((name) => ({ name })), seed: 1,
};
{
  const input: AnalyzeInput = { ...roto, trade: { partner: NAMES[4]!, give: [{ name: ten[2]![1]! }, { name: ten[2]![6]! }], get: [{ name: ten[4]![0]! }] } } as AnalyzeInput;
  const card = (analyzeLeague(input, snapshot) as { trade: { card: RotoTradeCard } }).trade.card;
  page("trade-roto-sample", "Trade card sample: roto", input, renderRotoTradeCard(card), card);
}
{
  const free = pool.slice(130, 160).map((p) => ({ name: p.name }));
  const input: AnalyzeInput = { ...roto, waiver: { candidates: free, top: 8 } } as AnalyzeInput;
  const card = (analyzeLeague(input, snapshot) as { waiver: { card: RotoWaiverCard } }).waiver.card;
  page("waiver-roto-sample", "Waiver card sample: roto", input, renderRotoWaiverCard(card), card);
}
