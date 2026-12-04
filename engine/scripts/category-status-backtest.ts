/**
 * Decided / in play / swing back-test (issue #47). MEASURES only: sets DECIDED_CUTOFF and DECIDED_MIN_SHARE_PLAYED in
 * src/catstatus.ts. Results: docs/category-status.md.
 *
 * Question: when a category is quoted near 0% for the side behind, even after that side makes its best pickups for the stat,
 * how often does the side behind really win it? Measured on the real 2025-26 season, part way through real weeks.
 *
 * For every full week from week 6, random pairs of 13-player rosters from the best 156 players (a 12-team league), checked at
 * the end of each day Monday to Saturday:
 * - banked: each side's real stats so far that week;
 * - games left: each player's per-game averages (games before the week) x his team's games left (the schedule, as the product);
 * - the engine's per-category chance with that live score (simulateWeeks with progress, 1,000 simulated weeks);
 * - the reachability test of src/catstatus.ts: the side behind adds its best k free agents for the stat (free agents: the next
 *   250 players by value, at least 5 games before the week) for all their games left, and the chance is re-run;
 * - the outcome: the real final totals, with the chosen free agents' REAL stats over the rest of the week added to the side
 *   behind. "Flipped" = the side behind won the category.
 * Then the flip rate by (share of the week played, quoted chance after the best move), for k = 0, 1 and 3 pickups.
 *
 * Data: the same export as calibration-backtest.ts (see its header for the bq command).
 * Run:  bun scripts/category-status-backtest.ts games.csv [--matchups 150] [--sims 1000] [--out results.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { luckScale, mondayOf, simulateWeeks, weeklyTotals, type SideProgress, type WeeklyTotals } from "../src/matchup";
import { mulberry32 } from "../src/simulate";
import { bestAdds, outOfReach, withAdds } from "../src/catstatus";
import { CATEGORIES, type Category, type SeasonAverages } from "../src/types";
import { addDays } from "../src/availability";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1]! : d; };
const file = args.find((a) => a.endsWith(".csv"))!;
const MATCHUPS = Number(flag("--matchups", "150")), SIMS = Number(flag("--sims", "1000")), OUT = flag("--out", "");
const FIRST_WEEK_INDEX = 5, ROSTERED = 156, FA = 250, SLOTS = 13, KS = [0, 1, 3];

const [head, ...lines] = readFileSync(file, "utf8").trim().split("\n");
const cols = head!.split(",");
const STAT = ["minutes", "fgm", "fga", "ftm", "fta", "fg3m", "ast", "stl", "blk", "turnovers", "pts", "reb"] as const;
interface G { pid: number; date: string; week: string; team: string; v: Record<string, number> }
const games: G[] = lines.map((l) => {
  const f = l.split(","); const o: Record<string, string> = {};
  cols.forEach((c, i) => (o[c] = f[i]!));
  const v: Record<string, number> = {};
  for (const c of STAT) v[c] = Number(o[c]);
  return { pid: Number(o.player_id), date: o.game_date!, week: mondayOf(o.game_date!), team: o.team_abbr!, v };
}).sort((a, b) => a.date.localeCompare(b.date));
const weeks = [...new Set(games.map((g) => g.week))].sort();
const fullWeeks = weeks.filter((w) => new Set(games.filter((g) => g.week === w).map((g) => g.date)).size >= 6);
const byPlayer = new Map<number, G[]>();
for (const g of games) (byPlayer.get(g.pid) ?? byPlayer.set(g.pid, []).get(g.pid)!).push(g);
const teamDates = new Map<string, Set<string>>();
for (const g of games) { const k = `${g.week}|${g.team}`; (teamDates.get(k) ?? teamDates.set(k, new Set()).get(k)!).add(g.date); }

function averages(gs: G[]): SeasonAverages {
  const n = gs.length, s = (k: string) => gs.reduce((a, g) => a + g.v[k]!, 0) / n;
  const fgm = s("fgm"), fga = s("fga"), ftm = s("ftm"), fta = s("fta");
  return { pts: s("pts"), reb: s("reb"), ast: s("ast"), stl: s("stl"), blk: s("blk"), fg3m: s("fg3m"), turnovers: s("turnovers"), fgm, fga, ftm, fta, fg_pct: fga ? fgm / fga : 0, ft_pct: fta ? ftm / fta : 0 };
}
const zero = (): WeeklyTotals => ({ pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 });
const realOf = (gs: G[]): WeeklyTotals => {
  const t = zero();
  for (const g of gs) { t.pts += g.v.pts!; t.reb += g.v.reb!; t.ast += g.v.ast!; t.stl += g.v.stl!; t.blk += g.v.blk!; t.fg3m += g.v.fg3m!; t.tov += g.v.turnovers!; t.fgm += g.v.fgm!; t.fga += g.v.fga!; t.ftm += g.v.ftm!; t.fta += g.v.fta!; }
  return t;
};
const plus = (a: WeeklyTotals, b: WeeklyTotals) => { const o = { ...a }; for (const k of Object.keys(o) as (keyof WeeklyTotals)[]) o[k] += b[k]; return o; };
/** Did side x beat side y in category c (real totals)? null: level. */
function beats(c: Category, x: WeeklyTotals, y: WeeklyTotals): boolean | null {
  const v = (t: WeeklyTotals) => c === "FG%" ? (t.fga ? t.fgm / t.fga : 0) : c === "FT%" ? (t.fta ? t.ftm / t.fta : 0)
    : t[({ PTS: "pts", REB: "reb", AST: "ast", STL: "stl", BLK: "blk", "3PM": "fg3m", TO: "tov" } as const)[c as "PTS"]];
  const a = v(x), b = v(y);
  if (a === b) return null;
  return c === "TO" ? a < b : a > b;
}

interface Rec { week: string; cat: Category; share: number; k: number; chance: number; oor: boolean; flipped: boolean }
const recs: Rec[] = [];
const rand = mulberry32(4747);
const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
const scale = luckScale(SLOTS);

for (const w of fullWeeks.slice(FIRST_WEEK_INDEX)) {
  const info = new Map<number, { avg: SeasonAverages; team: string; week: G[]; value: number }>();
  for (const [pid, gs] of byPlayer) {
    const prior = gs.filter((g) => g.date < w);
    if (prior.length < 5) continue;
    info.set(pid, { avg: averages(prior), team: prior[prior.length - 1]!.team, week: gs.filter((g) => g.week === w), value: 0 });
  }
  const ids = [...info.keys()];
  const keys: [(a: SeasonAverages) => number, number][] = [[(a) => a.pts, 1], [(a) => a.reb, 1], [(a) => a.ast, 1], [(a) => a.stl, 1], [(a) => a.blk, 1], [(a) => a.fg3m, 1], [(a) => a.turnovers, -1]];
  const st = keys.map(([f]) => { const xs = ids.map((i) => f(info.get(i)!.avg)); const m = xs.reduce((a, b) => a + b) / xs.length; return { m, s: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1 }; });
  for (const i of ids) { const p = info.get(i)!; p.value = keys.reduce((s, [f, sg], k) => s + sg * (f(p.avg) - st[k]!.m) / st[k]!.s, 0); }
  const ranked = ids.sort((a, b) => info.get(b)!.value - info.get(a)!.value);
  const rostered = ranked.slice(0, ROSTERED), freeAgents = ranked.slice(ROSTERED, ROSTERED + FA);
  const dates = (pid: number) => [...(teamDates.get(`${w}|${info.get(pid)!.team}`) ?? [])].sort();
  const days = Array.from({ length: 7 }, (_, i) => addDays(w, i));
  for (let m = 0; m < MATCHUPS; m++) {
    const s = shuffle(rostered.slice()).slice(0, 26), A = s.slice(0, 13), B = s.slice(13);
    for (let d = 0; d < 6; d++) {
      const cut = days[d]!;
      const side = (r: number[]): SideProgress & { full: WeeklyTotals; played: number; total: number } => {
        const banked = realOf(r.flatMap((p) => info.get(p)!.week.filter((g) => g.date <= cut)));
        const left = r.map((p) => ({ averages: info.get(p)!.avg, games: dates(p).filter((x) => x > cut).length, value: info.get(p)!.value }));
        const total = r.reduce((t, p) => t + dates(p).length, 0), leftG = left.reduce((t, x) => t + x.games, 0);
        return { banked, remaining: weeklyTotals(left, SLOTS), share: total > 0 ? leftG / total : 0, full: realOf(r.flatMap((p) => info.get(p)!.week)), played: total - leftG, total };
      };
      const a = side(A), b = side(B);
      const shareA = a.total ? a.played / a.total : 1, shareB = b.total ? b.played / b.total : 1;
      const share = Math.min(shareA, shareB);
      const sim = (x: SideProgress, y: SideProgress) => simulateWeeks(x.remaining, [y.remaining], { weeks: SIMS, seed: 1 + m, slots: SLOTS, progress: { me: x, opponent: y } }).categories as Record<string, number>;
      const base = sim(a, b);
      // Free agents: expected totals over their games left, and their real stats over the rest of the week.
      const fa = freeAgents.map((p) => ({ exp: weeklyTotals([{ averages: info.get(p)!.avg, games: dates(p).filter((x) => x > cut).length, value: 0 }], 1), real: realOf(info.get(p)!.week.filter((g) => g.date > cut)) }));
      const realBy = new Map(fa.map((x) => [x.exp, x.real]));
      const pool = fa.map((x) => x.exp);
      for (const c of CATEGORIES) {
        const p = base[c]!;
        const meBehind = p < 0.5;
        const behind = meBehind ? a : b, ahead = meBehind ? b : a;
        for (const k of KS) {
          const adds = bestAdds(c, behind, pool, k);
          let chance = meBehind ? p : 1 - p;
          if (adds.length) {
            const moved = withAdds(behind, adds);
            const q = (meBehind ? sim(moved, b) : sim(a, moved))[c]!;
            chance = meBehind ? q : 1 - q;
          }
          const oor = outOfReach(c, withAdds(behind, adds), ahead, scale);
          const finalBehind = adds.reduce((t, x) => plus(t, realBy.get(x)!), behind === a ? a.full : b.full);
          const flipped = beats(c, finalBehind, ahead === a ? a.full : b.full) === true;
          recs.push({ week: w, cat: c, share, k, chance, oor, flipped });
        }
      }
    }
  }
  console.error(`week ${w} done (${recs.length} records)`);
}

// ---- reporting ----
const SHARES = [0, 0.2, 0.35, 0.5, 0.65, 0.8, 1.0001];
const CHANCES = [0, 0.005, 0.01, 0.02, 0.03, 0.05, 0.1];
const pc = (x: number) => (x * 100).toFixed(1) + "%";
const out: Record<string, unknown> = { matchups: MATCHUPS, sims: SIMS, weeks: fullWeeks.slice(FIRST_WEEK_INDEX).length, records: recs.length };
const grid: Record<string, unknown>[] = [];
for (const k of KS) {
  console.log(`\nk = ${k} pickup(s): flip rate (n) by share played (rows) and quoted chance of the side behind after its best move (columns)`);
  console.log("share \\ chance".padEnd(16) + CHANCES.slice(0, -1).map((c, i) => `${pc(c)}-${pc(CHANCES[i + 1]!)}`.padStart(16)).join("") + "   out of reach");
  for (let i = 0; i < SHARES.length - 1; i++) {
    const lo = SHARES[i]!, hi = SHARES[i + 1]!;
    const row = recs.filter((r) => r.k === k && r.share >= lo && r.share < hi);
    const cells = CHANCES.slice(0, -1).map((c, j) => {
      const sub = row.filter((r) => !r.oor && r.chance >= c && r.chance < CHANCES[j + 1]!);
      const f = sub.filter((r) => r.flipped).length;
      grid.push({ k, share: [lo, Math.min(1, hi)], chance: [c, CHANCES[j + 1]], n: sub.length, flipped: f });
      return sub.length ? `${pc(f / sub.length)} (${sub.length})`.padStart(16) : "-".padStart(16);
    });
    const o = row.filter((r) => r.oor), of = o.filter((r) => r.flipped).length;
    grid.push({ k, share: [lo, Math.min(1, hi)], out_of_reach: true, n: o.length, flipped: of });
    console.log(`${(lo * 100).toFixed(0)}-${(Math.min(1, hi) * 100).toFixed(0)}%`.padEnd(16) + cells.join("") + `   ${o.length ? `${pc(of / o.length)} (${o.length})` : "-"}`);
  }
}
out.grid = grid;
// The rule: decided when (chance < cutoff and share >= guard) or out of reach. Flip rate among those labelled, worst share band.
console.log("\nRule check: flip rate among categories labelled decided (worst share band at or above the guard; pooled), every k");
const rules: Record<string, unknown>[] = [];
for (const cut of [0.005, 0.01, 0.02, 0.03, 0.05]) for (const guard of [0.2, 0.35, 0.5, 0.65]) {
  const res = KS.map((k) => {
    const lab = recs.filter((r) => r.k === k && ((r.chance < cut && r.share >= guard) || r.oor));
    let worst = 0;
    for (let i = 0; i < SHARES.length - 1; i++) {
      if (SHARES[i]! < guard) continue;
      const band = lab.filter((r) => r.share >= SHARES[i]! && r.share < SHARES[i + 1]! && !r.oor);
      if (band.length >= 50) worst = Math.max(worst, band.filter((r) => r.flipped).length / band.length);
    }
    const all = recs.filter((r) => r.k === k);
    return { k, labelled: lab.length, share_of_all: lab.length / all.length, flip: lab.filter((r) => r.flipped).length / (lab.length || 1), worst_band: worst };
  });
  rules.push({ cutoff: cut, guard, res });
  console.log(`cutoff ${pc(cut)} guard ${pc(guard)}: ` + res.map((r) => `k=${r.k} labelled ${pc(r.share_of_all)} flip ${pc(r.flip)} worst band ${pc(r.worst_band)}`).join(" | "));
}
out.rules = rules;
// The choice (src/catstatus.ts): the worst cell (share band at or above the guard, chance bin below the cutoff, n >= 100, any k).
// Rule: the smallest guard, then the largest cutoff at that guard, whose worst cell is at most 2%.
console.log("\nWorst cell (flip rate) by guard and cutoff, any k, cells with at least 100 cases");
const cells = grid.filter((c) => !c.out_of_reach) as { share: number[]; chance: number[]; n: number; flipped: number }[];
const choice: { guard: number; cutoff: number; worst: number }[] = [];
for (const guard of [0.2, 0.35, 0.5, 0.65]) for (const cut of [0.005, 0.01, 0.02, 0.03, 0.05]) {
  const worst = Math.max(0, ...cells.filter((c) => c.share[0]! >= guard - 1e-9 && c.chance[1]! <= cut + 1e-9 && c.n >= 100).map((c) => c.flipped / c.n));
  choice.push({ guard, cutoff: cut, worst });
  console.log(`guard ${pc(guard)} cutoff ${pc(cut)}: worst cell ${pc(worst)}`);
}
const ok = choice.filter((c) => c.worst <= 0.02);
const minGuard = Math.min(...ok.map((c) => c.guard));
const chosen = ok.filter((c) => c.guard === minGuard).sort((a, b) => b.cutoff - a.cutoff)[0];
console.log(`Chosen: guard ${pc(chosen!.guard)}, cutoff ${pc(chosen!.cutoff)} (worst cell ${pc(chosen!.worst)})`);
out.choice = { table: choice, chosen };
const oor = recs.filter((r) => r.oor);
console.log(`\nOut of reach (any share): ${oor.length} records, flipped ${oor.filter((r) => r.flipped).length}`);
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
