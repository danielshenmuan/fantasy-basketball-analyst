/**
 * Issue #58: the drop margin, measured. MEASURES only.
 *
 * On a snapshot, drafts 12-team, 13-player leagues snake-style by rest-of-season value (each pick among the best 3 left, seeded),
 * takes the next 40 players as the free-agent pool, and for every roster player D and a sample of free agents A measures what
 * dropping D for A costs a week for the rest of the season: the engine's own drop cost (dropguard.ts: typical opponents,
 * rest-of-season form, the two weeks after the matchup ending `--period-end`, daily lineups). It prints the cost by the gap in
 * rest-of-season value, value(D) - value(A), so the margin can be read off.
 *
 * Run:  bun scripts/drop-margin-measure.ts snapshot.json [--period-end 2026-12-13] [--leagues 4] [--each]
 */
import { readFileSync } from "node:fs";
import { moveSetup, resolveList, type AnalyzeInput } from "../src/analyze";
import { buildBaseline, blendBaselines, blendWeight } from "../src/baseline";
import { seasonLabel, startYear } from "../src/history";
import { afterMatchup, dropGuard } from "../src/dropguard";
import { mulberry32 } from "../src/simulate";
import type { PlayerSeason } from "../src/types";
import type { Snapshot } from "../src/snapshot";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1]! : d; };
const snapshot = JSON.parse(readFileSync(args[0]!, "utf8")) as Snapshot;
const periodEnd = flag("--period-end", "2026-12-13");
const leagues = Number(flag("--leagues", "4"));
const each = args.includes("--each");

const reference = snapshot.reference_season, current = seasonLabel(startYear(reference) + 1);
const poolOf = (season: string): PlayerSeason[] => snapshot.players.flatMap((p) => {
  const s = p.seasons.find((x) => x.season === season);
  return s && s.mpg > 0 && s.gp > 0 ? [{ player_id: p.id, name: p.name, gp: s.gp, mpg: s.mpg, averages: s.averages }] : [];
});
let baseline = buildBaseline(poolOf(reference), 156);
const cur = poolOf(current);
const w = cur.length >= 156 ? blendWeight(cur.reduce((m, p) => Math.max(m, p.gp), 0)) : 0;
if (w > 0) baseline = blendBaselines(baseline, buildBaseline(cur, 156), w);

const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const, ...(each ? { format: "h2h_each_category" as const } : {}) };
const wv = { lineup_slots: 10, horizon_weeks: 2, weeks: 2000 };
const base: AnalyzeInput = { league, roster: [], waiver: wv } as unknown as AnalyzeInput;
const st = moveSetup(base, wv, afterMatchup(snapshot, periodEnd), reference, current, baseline, "rest_of_season");
const ranked = [...st.estimated.values()].sort((a, b) => b.value - a.value);

const rows: { gap: number; pts: number; cats?: number }[] = [];
for (let L = 0; L < leagues; L++) {
  const rnd = mulberry32(100 + L);
  const left = ranked.slice(0, 200);
  const teams: typeof ranked[] = Array.from({ length: 12 }, () => []);
  for (let k = 0; k < 13; k++) for (let t = 0; t < 12; t++) {
    const team = k % 2 === 0 ? t : 11 - t;
    const pick = Math.floor(rnd() * Math.min(3, left.length));
    teams[team]!.push(left.splice(pick, 1)[0]!);
  }
  const fa = left.slice(0, 40);
  for (const team of [teams[1]!, teams[6]!, teams[10]!]) {
    const roster = resolveList(team.map((e) => ({ name: e.name })), snapshot, st.estimated, []);
    const g = dropGuard(st.env, roster, st.estimated);
    const sample = fa.filter((_, i) => i % 4 === 0);
    for (const d of roster) for (const a of sample) {
      const c = g.cost(d.id, a.id)!;
      rows.push({ gap: d.value - a.value, pts: -c.week_win_points, ...(c.delta_categories !== undefined ? { cats: -c.delta_categories } : {}) });
    }
  }
}

const q = (xs: number[], p: number) => { const s = [...xs].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };
const bins = [-Infinity, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 7, Infinity];
console.log(`pairs ${rows.length}; cost of the drop a week for the rest of the season, by value(D) - value(A)`);
console.log(`gap bin | n | ${each ? "categories" : "week win points"}: p25 / median / p75 / p90`);
for (let i = 0; i < bins.length - 1; i++) {
  const r = rows.filter((x) => x.gap > bins[i]! && x.gap <= bins[i + 1]!);
  if (r.length === 0) continue;
  const v = r.map((x) => (each ? x.cats! : x.pts));
  const f = (x: number) => x.toFixed(each ? 3 : 2);
  console.log(`(${bins[i]}, ${bins[i + 1]}] | ${r.length} | ${f(q(v, 0.25))} / ${f(q(v, 0.5))} / ${f(q(v, 0.75))} / ${f(q(v, 0.9))}`);
}
