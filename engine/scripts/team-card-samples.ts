/**
 * Writes the team-check card samples in docs/cards: a request, the rendered card page, for a nine-category, a points and a
 * roto league. Rosters are drafted from the snapshot (best by points + rebounds + assists, snake order), so the names are real.
 *
 * Run:  bun scripts/team-card-samples.ts snapshot.json
 * Snapshot: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { renderTeamCheckCard, type TeamCheckCard } from "../src/card";
import type { Snapshot } from "../src/snapshot";

const snapshot = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Snapshot;
const out = new URL("../../docs/cards/", import.meta.url).pathname;
const asOf = snapshot.generated_at.slice(0, 10);
const latest = (p: Snapshot["players"][number]) => p.seasons[p.seasons.length - 1]!;
const pool = snapshot.players
  .filter((p) => latest(p).gp >= 20)
  .sort((a, b) => { const x = latest(a).averages, y = latest(b).averages; return y.pts + y.reb + y.ast - (x.pts + x.reb + x.ast); });

/** Snake draft of `teams` rosters of `spots` players from the pool. */
function draft(teams: number, spots: number): string[][] {
  const rosters: string[][] = Array.from({ length: teams }, () => []);
  let i = 0;
  for (let r = 0; r < spots; r++)
    for (let k = 0; k < teams; k++) rosters[r % 2 === 0 ? k : teams - 1 - k]!.push(pool[i++]!.name);
  return rosters;
}

function write(name: string, title: string, input: AnalyzeInput) {
  const o = analyzeLeague(input, snapshot) as { team_card?: TeamCheckCard };
  writeFileSync(`${out}${name}-request.json`, JSON.stringify(input) + "\n");
  writeFileSync(`${out}${name}.html`,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{margin:0;padding:24px;background:#fafaf8}@media (prefers-color-scheme:dark){body{background:#141413}}</style></head><body>\n` +
    renderTeamCheckCard(o.team_card!) + "\n</body></html>\n");
  console.log(name, JSON.stringify(o.team_card));
}

const twelve = draft(12, 13);
// Pick 8 of a 12-team league, with the last player on IL.
const mine = twelve[7]!.map((name, i) => (i === 12 ? { name, status: "IL" } : { name }));
write("team-check-9cat-sample", "Team check card sample: 9 categories", {
  league: { teams: 12, roster_spots: 13 }, as_of: asOf, team_name: "Pick and Roll Call", matchup: { lineup_slots: 10 }, roster: mine,
});
write("team-check-points-sample", "Team check card sample: points", {
  league: { teams: 12, roster_spots: 13, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1, "Field goals made": 0.5, "Field goals attempted": -0.5, "Technical fouls": -2 } },
  as_of: asOf, team_name: "Pick and Roll Call", matchup: { lineup_slots: 10 }, roster: mine,
});

// Roto: 10 teams, season totals so far from each roster's own averages over 20 games.
const NINE = ["Points", "Rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Field goal percentage", "Free throw percentage", "Turnovers"];
const ten = draft(10, 13);
const byName = new Map(pool.map((p) => [p.name, latest(p).averages]));
const totals = (names: string[]) => {
  const s = (f: (a: Snapshot["players"][number]["seasons"][number]["averages"]) => number) => Math.round(names.reduce((t, n) => t + 20 * f(byName.get(n)!), 0));
  return { Points: s((a) => a.pts), Rebounds: s((a) => a.reb), Assists: s((a) => a.ast), Steals: s((a) => a.stl), Blocks: s((a) => a.blk), "3-pointers made": s((a) => a.fg3m), Turnovers: s((a) => a.turnovers),
    FGM: s((a) => a.fga * a.fg_pct), FGA: s((a) => a.fga), FTM: s((a) => a.fta * a.ft_pct), FTA: s((a) => a.fta) };
};
const NAMES = ["Pick and Roll Call", "Downtown Dribblers", "Glass Cleaners", "Fast Break Fund", "Splash Zone", "Paint Protectors", "Bench Mob", "Triple Threat", "Full Court Press", "And One"];
write("team-check-roto-sample", "Team check card sample: roto", {
  league: { teams: 10, roster_spots: 13, format: "roto", categories: NINE,
    standings: ten.map((r, i) => ({ team: NAMES[i]!, ...(i === 2 ? { me: true } : { roster: r.map((name) => ({ name })) }), totals: totals(r) })) },
  as_of: asOf, roster: ten[2]!.map((name) => ({ name })), seed: 1,
});
