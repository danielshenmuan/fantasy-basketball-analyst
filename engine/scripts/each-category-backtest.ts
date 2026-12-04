/**
 * Each-category calibration back-test (issue #51). MEASURES only; changes nothing.
 *
 * Same matchups as scripts/calibration-backtest.ts (every full week from week 6 of 2025-26, random 13-player rosters from the
 * 182 best players, season-to-date averages before the week, each team's real games that week), simulated in each-category
 * mode: counting totals are whole numbers, so categories can tie. Compares with what really happened:
 * - expected categories won (a tie = 0.5) against the real category score, by quote bucket;
 * - each category's win chance and tie chance against real wins and ties;
 * - the most likely result's quoted chance against how often it came true.
 * Run:  bun scripts/each-category-backtest.ts games.csv [--out results.json] [--matchups 300] [--sims 2000]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { simulateWeeks, weeklyTotals, mondayOf, type WeeklyPlayer } from "../src/matchup";
import { mulberry32 } from "../src/simulate";
import type { SeasonAverages } from "../src/types";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1]! : d; };
const file = args.find((a) => a.endsWith(".csv"))!;
const MATCHUPS = Number(flag("--matchups", "300")), SIMS = Number(flag("--sims", "2000"));
const GAMES = flag("--games", "team") as "team" | "player";
const OUT = flag("--out", "");
const MIN_PRIOR_GAMES = 15, FIRST_WEEK_INDEX = 5, POOL = 182, SLOTS = 13;

const [head, ...lines] = readFileSync(file, "utf8").trim().split("\n");
const cols = head!.split(",");
interface G { pid: number; gid: string; date: string; week: string; team: string; v: Record<string, number> }
const games: G[] = lines.map((l) => {
  const f = l.split(","); const o: Record<string, string> = {};
  cols.forEach((c, i) => (o[c] = f[i]!));
  const v: Record<string, number> = {};
  for (const c of ["minutes", "fgm", "fga", "ftm", "fta", "fg3m", "fg3a", "oreb", "dreb", "ast", "stl", "blk", "turnovers", "pf", "pts", "reb"]) v[c] = Number(o[c]);
  const dbl = [v.pts!, v.reb!, v.ast!, v.stl!, v.blk!].filter((x) => x >= 10).length;
  v.dd = dbl >= 2 ? 1 : 0; v.td = dbl >= 3 ? 1 : 0;
  return { pid: Number(o.player_id), gid: o.game_id!, date: o.game_date!, week: mondayOf(o.game_date!), team: o.team_abbr!, v };
}).sort((a, b) => a.date.localeCompare(b.date));

const weeks = [...new Set(games.map((g) => g.week))].sort();
// full weeks only: all 30 teams' weekly game counts exist and the week has 7 distinct game dates (drops the partial first/last week)
const fullWeeks = weeks.filter((w) => new Set(games.filter((g) => g.week === w).map((g) => g.date)).size >= 6);
const byPlayer = new Map<number, G[]>();
for (const g of games) (byPlayer.get(g.pid) ?? byPlayer.set(g.pid, []).get(g.pid)!).push(g);
const teamGames = new Map<string, Set<string>>(); // `${week}|${team}` -> game ids
for (const g of games) { const k = `${g.week}|${g.team}`; (teamGames.get(k) ?? teamGames.set(k, new Set()).get(k)!).add(g.gid); }

function averages(gs: G[]): SeasonAverages {
  const n = gs.length, s = (k: string) => gs.reduce((a, g) => a + g.v[k]!, 0) / n;
  const fgm = s("fgm"), fga = s("fga"), ftm = s("ftm"), fta = s("fta");
  return { pts: s("pts"), reb: s("reb"), ast: s("ast"), stl: s("stl"), blk: s("blk"), fg3m: s("fg3m"), turnovers: s("turnovers"),
    min: s("minutes"), oreb: s("oreb"), dreb: s("dreb"), pf: s("pf"), fg3a: s("fg3a"), dd_rate: s("dd"), td_rate: s("td"),
    fgm, fga, ftm, fta, fg_pct: fga ? fgm / fga : 0, ft_pct: fta ? ftm / fta : 0 };
}


const CATS = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "TO", "FG%", "FT%"] as const;
/** Real result per category: 1 win, 0 loss, 0.5 tie (TO: fewer wins). Real totals are whole numbers. */
function actualCats(me: Record<string, number>, op: Record<string, number>): number[] {
  const cmp = (a: number, b: number) => (a === b ? 0.5 : a > b ? 1 : 0);
  const fg = (t: Record<string, number>) => (t.fga ? t.fgm! / t.fga : 0), ft = (t: Record<string, number>) => (t.fta ? t.ftm! / t.fta : 0);
  return [cmp(me.pts!, op.pts!), cmp(me.reb!, op.reb!), cmp(me.ast!, op.ast!), cmp(me.stl!, op.stl!), cmp(me.blk!, op.blk!),
    cmp(me.fg3m!, op.fg3m!), cmp(op.turnovers!, me.turnovers!), cmp(fg(me), fg(op)), cmp(ft(me), ft(op))];
}

interface Row { week: string; score: number; actual: number; cw: number[]; cq: number[]; ct: number[]; top: string; topP: number; real: string }
const rows: Row[] = [];
const rand = mulberry32(2026);
const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };

fullWeeks.slice(FIRST_WEEK_INDEX).forEach((w) => {
  const info = new Map<number, { avg: SeasonAverages; team: string; real: G[]; value: number }>();
  for (const [pid, gs] of byPlayer) {
    const prior = gs.filter((g) => g.date < w);
    if (prior.length < MIN_PRIOR_GAMES) continue;
    info.set(pid, { avg: averages(prior), team: prior[prior.length - 1]!.team, real: gs.filter((g) => g.week === w), value: 0 });
  }
  const ids = [...info.keys()];
  const stat = (f: (a: SeasonAverages) => number) => { const xs = ids.map((i) => f(info.get(i)!.avg)); const m = xs.reduce((a, b) => a + b) / xs.length; return { m, s: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1 }; };
  const keys: [(a: SeasonAverages) => number, number][] = [[(a) => a.pts, 1], [(a) => a.reb, 1], [(a) => a.ast, 1], [(a) => a.stl, 1], [(a) => a.blk, 1], [(a) => a.fg3m, 1], [(a) => a.turnovers, -1]];
  const st = keys.map(([f]) => stat(f));
  for (const i of ids) { const p = info.get(i)!; p.value = keys.reduce((s, [f, sg], k) => s + sg * (f(p.avg) - st[k]!.m) / st[k]!.s, 0); }
  const pool = ids.sort((a, b) => info.get(b)!.value - info.get(a)!.value).slice(0, POOL);
  const gamesOf = (pid: number) => GAMES === "team" ? (teamGames.get(`${w}|${info.get(pid)!.team}`)?.size ?? 0) : info.get(pid)!.real.length;
  const toPlayers = (r: number[]): WeeklyPlayer[] => r.map((p) => ({ averages: info.get(p)!.avg, games: gamesOf(p), value: info.get(p)!.value }));
  const KEYS = ["fgm", "fga", "ftm", "fta", "fg3m", "ast", "stl", "blk", "turnovers", "pts", "reb"];
  const actual = (r: number[]) => {
    const t: Record<string, number> = Object.fromEntries(KEYS.map((k) => [k, 0]));
    for (const p of r) for (const g of info.get(p)!.real) for (const k of KEYS) t[k]! += g.v[k]!;
    return t;
  };
  for (let m = 0; m < MATCHUPS; m++) {
    const s = shuffle(pool.slice()).slice(0, 26), A = s.slice(0, 13), B = s.slice(13);
    const res = simulateWeeks(weeklyTotals(toPlayers(A), SLOTS), [weeklyTotals(toPlayers(B), SLOTS)], { weeks: SIMS, seed: 1 + m, slots: SLOTS, eachCategory: { tieValue: 0.5 } });
    const cw = actualCats(actual(A), actual(B));
    const W = cw.filter((x) => x === 1).length, L = cw.filter((x) => x === 0).length, T = cw.length - W - L;
    const [top, topP] = res.each!.results[0]!;
    rows.push({ week: w, score: res.each!.score, actual: W + 0.5 * T, cw, cq: CATS.map((k) => (res.categories as any)[k]), ct: CATS.map((k) => (res.categoryTies as any)[k]), top, topP, real: `${W}-${L}-${T}` });
  }
});

// ---- reporting ----
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const out: any = { games: GAMES, matchups: MATCHUPS, sims: SIMS, weeksUsed: new Set(rows.map((r) => r.week)).size, matchupsTotal: rows.length };
// expected categories won, by quote bucket (one category wide)
const EB = [0, 2.5, 3.5, 4, 4.5, 5, 5.5, 6.5, 9.01];
out.expected = {
  meanQuote: mean(rows.map((r) => r.score)), meanActual: mean(rows.map((r) => r.actual)),
  rmse: Math.sqrt(mean(rows.map((r) => (r.score - r.actual) ** 2))), rmseConstant: Math.sqrt(mean(rows.map((r) => (4.5 - r.actual) ** 2))),
  slope: (() => { let sxy = 0, sxx = 0; for (const r of rows) { sxy += (r.score - 4.5) * (r.actual - 4.5); sxx += (r.score - 4.5) ** 2; } return sxy / sxx; })(),
  table: EB.slice(0, -1).map((lo, i) => { const hi = EB[i + 1]!, sub = rows.filter((r) => r.score >= lo && r.score < hi); return sub.length ? { bucket: `${lo}-${Math.min(hi, 9)}`, n: sub.length, meanQuote: mean(sub.map((r) => r.score)), actual: mean(sub.map((r) => r.actual)) } : null; }).filter(Boolean),
};
// each category: win chance (a tie is not a win) and tie chance against real outcomes
const WB = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001];
out.categories = CATS.map((c, k) => ({
  cat: c, winQuote: mean(rows.map((r) => r.cq[k]!)), winActual: mean(rows.map((r) => (r.cw[k] === 1 ? 1 : 0))),
  tieQuote: mean(rows.map((r) => r.ct[k]!)), tieActual: mean(rows.map((r) => (r.cw[k] === 0.5 ? 1 : 0))),
  brier: mean(rows.map((r) => (r.cq[k]! - (r.cw[k] === 1 ? 1 : 0)) ** 2)),
}));
const all = rows.flatMap((r) => r.cq.map((q, k) => ({ q, y: r.cw[k] === 1 ? 1 : 0 })));
out.allCategories = WB.slice(0, -1).map((lo, i) => { const hi = WB[i + 1]!, sub = all.filter((p) => p.q >= lo && p.q < hi); return sub.length ? { bucket: `${Math.round(lo * 100)}-${Math.round(Math.min(hi, 1) * 100)}%`, n: sub.length, meanQuote: mean(sub.map((p) => p.q)), actual: mean(sub.map((p) => p.y)) } : null; }).filter(Boolean);
out.mostLikely = { meanQuote: mean(rows.map((r) => r.topP)), hitRate: mean(rows.map((r) => (r.top === r.real ? 1 : 0))) };
out.ties = { quotePerWeek: mean(rows.map((r) => r.ct.reduce((a, b) => a + b, 0))), actualPerWeek: mean(rows.map((r) => r.cw.filter((x) => x === 0.5).length)) };
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
const pc = (x: number) => (x * 100).toFixed(1) + "%", f2 = (x: number) => x.toFixed(2);
console.log(`weeks=${out.weeksUsed} matchups=${rows.length}`);
console.log(`EXPECTED CATEGORIES WON: quote ${f2(out.expected.meanQuote)} actual ${f2(out.expected.meanActual)} RMSE ${f2(out.expected.rmse)} (constant 4.5: ${f2(out.expected.rmseConstant)}) slope ${out.expected.slope.toFixed(3)}`);
for (const t of out.expected.table) console.log(`  ${t.bucket.padEnd(8)} ${String(t.n).padStart(6)}  quote ${f2(t.meanQuote)}  actual ${f2(t.actual)}`);
console.log("CATEGORY  win quote/actual  tie quote/actual  brier");
for (const c of out.categories) console.log(`  ${c.cat.padEnd(4)} ${pc(c.winQuote)} / ${pc(c.winActual)}   ${pc(c.tieQuote)} / ${pc(c.tieActual)}   ${c.brier.toFixed(4)}`);
console.log("ALL CATEGORY WIN CHANCES: bucket n quote actual");
for (const t of out.allCategories) console.log(`  ${t.bucket.padEnd(8)} ${String(t.n).padStart(6)}  ${pc(t.meanQuote)}  ${pc(t.actual)}`);
console.log(`MOST LIKELY RESULT: quoted ${pc(out.mostLikely.meanQuote)} came true ${pc(out.mostLikely.hitRate)}`);
console.log(`TIES PER WEEK: quoted ${f2(out.ties.quotePerWeek)} actual ${f2(out.ties.actualPerWeek)}`);
