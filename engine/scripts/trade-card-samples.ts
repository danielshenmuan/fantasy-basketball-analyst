/**
 * Writes the trade card samples in docs/cards: a request and the rendered card page, for a nine-category evaluation, a points
 * league, a daily-lock 2-for-1 with a stated punt, and an offer search. Rosters are drafted from the snapshot (best by points
 * + rebounds + assists, snake order), so the names are real.
 *
 * Run:  bun scripts/trade-card-samples.ts snapshot.json
 * Snapshot: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { renderTradeCard, type TradeCard } from "../src/card";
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
  const o = analyzeLeague(input, snapshot) as { trade?: { card?: TradeCard } };
  const card = o.trade!.card!;
  writeFileSync(`${out}${name}-request.json`, JSON.stringify(input) + "\n");
  writeFileSync(`${out}${name}.html`,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{margin:0;padding:24px;background:#fafaf8}@media (prefers-color-scheme:dark){body{background:#141413}}</style></head><body>\n` +
    renderTradeCard(card) + "\n</body></html>\n");
  console.log(name, JSON.stringify(card));
}

const twelve = draft(12, 13);
const mine = twelve[7]!, theirs = twelve[4]!;
const ref = (name: string) => ({ name });
const league = { teams: 12, roster_spots: 13 };
// Pick 8 gives a guard from mid-roster for a big from pick 5's roster.
const evaluate = { lineup_slots: 10, give: [ref(mine[3]!)], get: [ref(theirs[4]!)], other_roster: theirs.map(ref) };

write("trade-9cat-sample", "Trade card sample: 9 categories", { league, as_of: asOf, roster: mine.map(ref), trade: evaluate });
write("trade-points-sample", "Trade card sample: points", {
  league: { ...league, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1, "Field goals made": 0.5, "Field goals attempted": -0.5 } },
  as_of: asOf, roster: mine.map(ref), trade: evaluate,
});
// Daily lineups, two for one: the side getting two drops its lowest-valued player; the side giving two fills the open spot.
write("trade-daily-sample", "Trade card sample: daily lineups, two for one, stated punt", {
  league: { ...league, lineup_lock: "daily" }, as_of: asOf, roster: mine.map(ref),
  trade: { ...evaluate, give: [ref(mine[3]!), ref(mine[9]!)], get: [ref(theirs[2]!)], punt: ["FT%"] },
});
// Search with the team that drafted first.
write("trade-search-sample", "Trade card sample: offer search", {
  league, as_of: asOf, roster: mine.map(ref), trade: { lineup_slots: 10, search: true, top: 5, other_roster: twelve[0]!.map(ref) },
});
// Each-category league (issues #67, #73): category wins over the rest of the season, whole-point category rows, the stated-punt line.
write("trade-each-sample", "Trade card sample: each category counts, stated punt", {
  league: { ...league, format: "h2h_each_category" }, as_of: asOf, roster: mine.map(ref), trade: { ...evaluate, punt: ["AST"] },
});
