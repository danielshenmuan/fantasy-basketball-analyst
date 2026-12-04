/**
 * Issue #50: the rank gaps of the one-for-one offers the trade search produces, to set the veto-note thresholds
 * (docs/trade-veto-note.md). Drafts 12 rosters of 13 two ways (by the engine's value with noise, and by points + rebounds +
 * assists), searches every ordered pair of teams, and prints the distribution of the rank ratio and gap of the offers, with
 * ranks by the engine's player value (the note's fallback when the host rank is missing).
 *
 * Run:  bun scripts/veto-gap-measure.ts snapshot.json
 */
import { readFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput, type TradeOutput } from "../src/analyze";
import { blendBaselines, blendWeight, buildBaseline } from "../src/baseline";
import { categoryZ } from "../src/fantasyValue";
import { estimateAverages, seasonLabel } from "../src/history";
import { historyOf, type Snapshot } from "../src/snapshot";
import { CATEGORIES, type PlayerSeason } from "../src/types";
import { rankGap } from "../src/veto";

const snapshot = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Snapshot;
const TEAMS = 12, SPOTS = 13;
const reference = snapshot.reference_season;
const poolOf = (season: string): PlayerSeason[] => snapshot.players.flatMap((p) => {
  const s = p.seasons.find((x) => x.season === season);
  return s && s.mpg > 0 && s.gp > 0 ? [{ player_id: p.id, name: p.name, gp: s.gp, mpg: s.mpg, averages: s.averages }] : [];
});
let baseline = buildBaseline(poolOf(reference), TEAMS * SPOTS);
const current = seasonLabel(Number(reference.slice(0, 4)) + 1);
const cur = poolOf(current);
const w = cur.length >= TEAMS * SPOTS ? blendWeight(cur.reduce((m, p) => Math.max(m, p.gp), 0)) : 0;
if (w > 0) baseline = blendBaselines(baseline, buildBaseline(cur, TEAMS * SPOTS), w);
const valued = snapshot.players.flatMap((p) => {
  const e = estimateAverages(historyOf(p), reference, { current });
  if (!e.averages) return [];
  const z = categoryZ(e.averages, baseline);
  return [{ name: p.name, value: CATEGORIES.reduce((t, c) => t + z[c], 0), a: e.averages }];
}).sort((a, b) => b.value - a.value);
const rank = new Map(valued.map((p, i) => [p.name, i + 1]));

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
function draft(order: string[]): string[][] {
  const rosters: string[][] = Array.from({ length: TEAMS }, () => []);
  let i = 0;
  for (let r = 0; r < SPOTS; r++) for (let k = 0; k < TEAMS; k++) rosters[r % 2 === 0 ? k : TEAMS - 1 - k]!.push(order[i++]!);
  return rosters;
}
const byNoisyValue = valued.map((p, i) => ({ n: p.name, k: i + 1 + (rnd() - 0.5) * 30 })).sort((a, b) => a.k - b.k).map((x) => x.n);
const byCounting = [...valued].sort((x, y) => y.a.pts + y.a.reb + y.a.ast - (x.a.pts + x.a.reb + x.a.ast)).map((p) => p.name);

const asOf = snapshot.generated_at.slice(0, 10);
const rows: { ratio: number; gap: number; give: number; get: number }[] = [];
const counts: Record<string, number> = {};
for (const [label, order] of [["value+noise", byNoisyValue], ["pts+reb+ast", byCounting]] as const) {
  const lg = draft(order);
  for (let a = 0; a < TEAMS; a++)
    for (let b = 0; b < TEAMS; b++) {
      if (a === b) continue;
      const input: AnalyzeInput = {
        league: { teams: TEAMS, roster_spots: SPOTS }, as_of: asOf, roster: lg[a]!.map((name) => ({ name })), leagues: 50,
        trade: { lineup_slots: 10, search: true, top: 5, horizon: "weeks", horizon_weeks: 1, weeks: 1500, other_roster: lg[b]!.map((name) => ({ name })) },
      };
      const t = (analyzeLeague(input, snapshot) as { trade: TradeOutput }).trade;
      for (const o of t.offers ?? []) {
        const g = rank.get(o.give)!, r = rank.get(o.get)!;
        rows.push({ ...rankGap(g, r), give: g, get: r });
      }
    }
  counts[label] = rows.length - (Object.values(counts).reduce((t, n) => t + n, 0));
  console.error(label, "offers so far", rows.length);
}
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };
const ratios = rows.map((r) => Math.round(r.ratio * 10) / 10), gaps = rows.map((r) => r.gap);
console.log(JSON.stringify({
  offers: rows.length,
  ratio: Object.fromEntries([0.5, 0.75, 0.9, 0.95, 0.99].map((p) => [p, q(ratios, p)])),
  gap: Object.fromEntries([0.5, 0.75, 0.9, 0.95, 0.99].map((p) => [p, q(gaps, p)])),
  // Share of offers flagged (percent) for each ratio and gap threshold.
  flagged_pct: Object.fromEntries([3, 4, 5, 6].map((r) => [`ratio>=${r}`, Object.fromEntries([40, 60, 80, 100, 120].map((g) => [`gap>=${g}`, Math.round((rows.filter((x) => x.ratio >= r && x.gap >= g).length / rows.length) * 1000) / 10]))])),
  by_draft: counts,
  extremes: [...rows].sort((a, b) => b.ratio - a.ratio).slice(0, 8).map((x) => ({ ...x, ratio: Math.round(x.ratio * 10) / 10 })),
}, null, 1));
