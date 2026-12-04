/**
 * Writes the waiver card samples in docs/cards: a request and the rendered card page, for a nine-category league with a stated
 * punt, a points league, a daily-lock league, and a team for which no pickup helps. Rosters are drafted from the snapshot (best
 * by points + rebounds + assists, snake order) and the candidates are the next players in that order, so the names are real.
 *
 * Run:  bun scripts/waiver-card-samples.ts snapshot.json
 * Snapshot: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { renderWaiverCard, type WaiverCard } from "../src/card-waiver";
import type { Snapshot } from "../src/snapshot";

const snapshot = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Snapshot;
const out = new URL("../../docs/cards/", import.meta.url).pathname;
const asOf = snapshot.generated_at.slice(0, 10);
const latest = (p: Snapshot["players"][number]) => p.seasons[p.seasons.length - 1]!;
const pool = snapshot.players
  .filter((p) => latest(p).gp >= 10)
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
  const o = analyzeLeague(input, snapshot) as { waiver?: { card?: WaiverCard } };
  const card = o.waiver!.card!;
  writeFileSync(`${out}${name}-request.json`, JSON.stringify(input) + "\n");
  writeFileSync(`${out}${name}.html`,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{margin:0;padding:24px;background:#fafaf8}@media (prefers-color-scheme:dark){body{background:#141413}}</style></head><body>\n` +
    renderWaiverCard(card) + "\n</body></html>\n");
  console.log(name, JSON.stringify(card));
}

const teams = 12, spots = 13;
const twelve = draft(teams, spots);
const ref = (name: string) => ({ name });
const league = { teams, roster_spots: spots };
const mine = twelve[7]!;
// The free-agent list: the 30 players right after the draft.
const free = pool.slice(teams * spots, teams * spots + 30).map((p) => ref(p.name));
const waiver = { lineup_slots: 10, candidates: free, top: 8 };

write("waiver-9cat-sample", "Waiver card sample: 9 categories, stated punt", {
  league, as_of: asOf, team_name: "Downtown Splash", roster: mine.map(ref), waiver: { ...waiver, punt: ["FT%"] },
});
write("waiver-points-sample", "Waiver card sample: points", {
  league: { ...league, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1, "Field goals made": 0.5, "Field goals attempted": -0.5 } },
  as_of: asOf, team_name: "Downtown Splash", roster: mine.map(ref), waiver,
});
write("waiver-daily-sample", "Waiver card sample: daily lineups", {
  league: { ...league, lineup_lock: "daily" }, as_of: asOf, team_name: "Downtown Splash", roster: mine.map(ref), waiver,
});
// The team that drafted first, offered only the last players on the list: no pickup helps.
write("waiver-none-sample", "Waiver card sample: no pickup helps", {
  league, as_of: asOf, team_name: "Glass Cleaners", roster: twelve[0]!.map(ref),
  waiver: { lineup_slots: 10, candidates: pool.slice(-20).map((p) => ref(p.name)), top: 8 },
});
// Each-category league (issues #67, #73): category wins added, whole-point categories, the stated-punt line.
write("waiver-each-sample", "Waiver card sample: each category counts, stated punt", {
  league: { ...league, format: "h2h_each_category" }, as_of: asOf, team_name: "Downtown Splash", roster: mine.map(ref), waiver: { ...waiver, punt: ["AST"] },
});
