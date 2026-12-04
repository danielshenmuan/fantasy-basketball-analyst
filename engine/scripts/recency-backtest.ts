/**
 * Recent-form weights back-test (issue #45). MEASURES only; changes nothing.
 *
 * For every Monday D of 2025-26, every player is estimated from information before D only: his last-7, last-15 and
 * last-30-day splits, his season to date and (early in the season) his previous season, exactly the numbers the nightly
 * snapshot carries. The estimate is compared with what he really did:
 *   - pickups: his per-game production in the week D..D+6 (waiver and streaming decisions look one week ahead);
 *   - trades:  his per-game production over the rest of the regular season from D.
 * Error = the sum over the nine standard categories of the squared per-game error in league standard deviations (FG% and FT%
 * as made-minus-league-rate-times-attempts "impact", as in the engine's z-scores), weighted by the games he played in the target.
 *
 * Models:
 *   legacy   the engine before #45: three completed seasons (2022-23..2024-25), this season only for players with none.
 *   season   season to date (+ previous season while the season is short): the fallback for snapshots without splits.
 *   blend    sum_k a_k * games_k * avg_k / sum_k a_k * games_k over the windows: games-weighted, so a window with one or two
 *            games barely moves the estimate (shrinkage toward the season by games played).
 *   minutes  as blend, but per-minute rates and minutes per game get their own weights: est = rate(b) x minutes(a).
 * Weights are fitted on odd weeks and checked on even weeks (and the reverse); the chosen numbers go in docs/recent-form.md.
 *
 * Export the data first (needs the bq CLI and the pipeline repo):
 *   bq query --use_legacy_sql=false --format=csv --max_rows=100000 --project_id=fantasy-survivor-app \
 *     'SELECT player_id, game_id, game_date, team_abbr, minutes, fgm,fga,ftm,fta,fg3m,fg3a,oreb,dreb,ast,stl,blk,turnovers,pf,pts,reb
 *      FROM `fantasy-survivor-app.nba_data.v_player_daily_game_stats` WHERE season="2025-26" AND minutes > 0' > games.csv
 *   (cd nba_api/jobs && python snapshot_export.py --out prior.json --today 2025-10-15)   # season lines 2022-23..2024-25
 * Run:  bun scripts/recency-backtest.ts games.csv prior.json [--out results.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { estimateAverages } from "../src/history";
import type { PlayerHistory, SeasonLine } from "../src/types";

const args = process.argv.slice(2);
const csv = args.find((a) => a.endsWith(".csv"))!;
const priorFile = args.find((a) => a.endsWith(".json") && args[args.indexOf(a) - 1] !== "--out")!;
const OUT = args.includes("--out") ? args[args.indexOf("--out") + 1]! : "";

// stat vector: per-game sums
const S = ["pts", "reb", "ast", "stl", "blk", "fg3m", "turnovers", "fgm", "fga", "ftm", "fta", "minutes"] as const;
const N = S.length, MIN = 11;
type Vec = Float64Array;
const zero = (): Vec => new Float64Array(N);

const [head, ...lines] = readFileSync(csv, "utf8").trim().split("\n");
const cols = head!.split(",");
interface G { pid: number; date: string; v: Vec }
const games: G[] = lines.map((l) => {
  const f = l.split(",");
  const o: Record<string, string> = {};
  cols.forEach((c, i) => (o[c] = f[i]!));
  const v = zero();
  S.forEach((k, i) => (v[i] = Number(o[k])));
  return { pid: Number(o.player_id), date: o.game_date!, v };
}).filter((g) => g.v[MIN]! > 0).sort((a, b) => a.date.localeCompare(b.date));
const byPlayer = new Map<number, G[]>();
for (const g of games) (byPlayer.get(g.pid) ?? byPlayer.set(g.pid, []).get(g.pid)!).push(g);
const lastDate = games[games.length - 1]!.date;

// previous seasons (2022-23..2024-25) from a snapshot exported as of 2025-10-15
const prior = JSON.parse(readFileSync(priorFile, "utf8")) as { players: { id: number; name: string; seasons: SeasonLine[] }[] };
const PREV = "2024-25";
const hist = new Map<number, PlayerHistory>();
for (const p of prior.players) hist.set(p.id, { player_id: p.id, name: p.name, seasons: p.seasons.filter((s) => s.season !== "2025-26") });

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// --- category scale: per-game sds among rotation players of 2025-26 (>= 25 games, >= 20 mpg)
const seasonAvg: Vec[] = [];
for (const gs of byPlayer.values()) {
  if (gs.length < 25) continue;
  const t = zero();
  for (const g of gs) for (let i = 0; i < N; i++) t[i] += g.v[i]!;
  for (let i = 0; i < N; i++) t[i] /= gs.length;
  if (t[MIN]! >= 20) seasonAvg.push(t);
}
const mean = (f: (v: Vec) => number) => seasonAvg.reduce((a, v) => a + f(v), 0) / seasonAvg.length;
const sd = (f: (v: Vec) => number) => { const m = mean(f); return Math.sqrt(seasonAvg.reduce((a, v) => a + (f(v) - m) ** 2, 0) / seasonAvg.length); };
const lgFg = seasonAvg.reduce((a, v) => a + v[7]!, 0) / seasonAvg.reduce((a, v) => a + v[8]!, 0);
const lgFt = seasonAvg.reduce((a, v) => a + v[9]!, 0) / seasonAvg.reduce((a, v) => a + v[10]!, 0);
const CAT: ((v: Vec) => number)[] = [
  (v) => v[0]!, (v) => v[1]!, (v) => v[2]!, (v) => v[3]!, (v) => v[4]!, (v) => v[5]!, (v) => v[6]!,
  (v) => v[7]! - lgFg * v[8]!, (v) => v[9]! - lgFt * v[10]!,
];
const CAT_SD = CAT.map(sd);
const MIN_SD = sd((v) => v[MIN]!);
/** Nine-category standardized squared error of a per-game estimate. */
function catErr(est: Vec, act: Vec): number {
  let e = 0;
  for (let c = 0; c < CAT.length; c++) e += ((CAT[c]!(est) - CAT[c]!(act)) / CAT_SD[c]!) ** 2;
  return e;
}

// --- samples
const WIN = { l7: 7, l15: 15, l30: 30 } as const;
type W = "l7" | "l15" | "l30" | "s" | "p";
interface Agg { g: number; sum: Vec }
interface Sample { pid: number; d: string; week: number; w: Record<W, Agg>; legacy: Vec | null; tgtG: number; tgt: Vec; prevMpg: number }
const mondays: string[] = [];
for (let d = "2025-10-27"; d <= "2026-04-06"; d = addDays(d, 7)) mondays.push(d);

function vecOfAverages(a: Record<string, number | undefined>, mpg: number): Vec {
  const v = zero();
  S.forEach((k, i) => (v[i] = k === "minutes" ? mpg : (a[k] ?? 0)));
  return v;
}
const prevLine = new Map<number, { g: number; v: Vec }>();
for (const [id, h] of hist) {
  const s = h.seasons.find((x) => x.season === PREV);
  if (s && s.gp > 0) prevLine.set(id, { g: s.gp, v: vecOfAverages(s.averages as unknown as Record<string, number>, s.mpg) });
}
const legacyCache = new Map<number, Vec | null>();
function legacyOf(pid: number, seasonSoFar: G[]): Vec | null {
  const h = hist.get(pid);
  if (h && h.seasons.some((s) => s.gp > 0)) {
    if (!legacyCache.has(pid)) {
      const e = estimateAverages(h, PREV);
      legacyCache.set(pid, e.averages ? vecOfAverages(e.averages as unknown as Record<string, number>, e.averages.min ?? 0) : null);
    }
    return legacyCache.get(pid)!;
  }
  if (seasonSoFar.length >= 5) { // D10: only a player with no completed season is judged on this one
    const t = zero();
    for (const g of seasonSoFar) for (let i = 0; i < N; i++) t[i] += g.v[i]! / seasonSoFar.length;
    return t;
  }
  return null;
}

function aggregate(gs: G[]): Agg {
  const sum = zero();
  for (const g of gs) for (let i = 0; i < N; i++) sum[i] += g.v[i]!;
  return { g: gs.length, sum };
}
function samples(horizon: "week" | "ros"): Sample[] {
  const out: Sample[] = [];
  const dates = horizon === "week" ? mondays : mondays.filter((d) => d >= "2025-11-03" && d <= "2026-03-16");
  dates.forEach((d, week) => {
    const end = horizon === "week" ? addDays(d, 6) : lastDate;
    for (const [pid, gs] of byPlayer) {
      const before = gs.filter((g) => g.date < d);
      const tgt = gs.filter((g) => g.date >= d && g.date <= end);
      if (tgt.length === 0) continue;
      const prev = prevLine.get(pid);
      const w: Record<W, Agg> = {
        l7: aggregate(before.filter((g) => g.date >= addDays(d, -WIN.l7))),
        l15: aggregate(before.filter((g) => g.date >= addDays(d, -WIN.l15))),
        l30: aggregate(before.filter((g) => g.date >= addDays(d, -WIN.l30))),
        s: aggregate(before),
        p: prev ? { g: prev.g, sum: prev.v.map((x) => x * prev.g) as Vec } : { g: 0, sum: zero() },
      };
      // pool = players a manager could be weighing, from pre-D information only: 10+ minutes this season or last 15 days, or last season
      const mpgOf = (a: Agg) => (a.g ? a.sum[MIN]! / a.g : 0);
      if (!(mpgOf(w.s) >= 10 || mpgOf(w.l15) >= 10 || (w.s.g < 5 && mpgOf(w.p) >= 10))) continue;
      const t = aggregate(tgt);
      for (let i = 0; i < N; i++) t.sum[i] /= t.g;
      out.push({ pid, d, week, w, legacy: legacyOf(pid, before), tgtG: t.g, tgt: t.sum, prevMpg: mpgOf(w.p) });
    }
  });
  return out;
}

// --- models
interface Params { a: Partial<Record<W, number>>; b?: Partial<Record<W, number>>; prevA: number; prevCap: number; enough: number; prevRatesOnly?: boolean }
/** Kernel estimate: sum_k a_k * sum_k / sum_k a_k * g_k. Previous season only while the season has fewer than `enough` games. */
function kernel(s: Sample, a: Partial<Record<W, number>>, p: Params, usePrev = true): Vec | null {
  const est = zero();
  let den = 0;
  for (const k of ["l7", "l15", "l30", "s"] as const) {
    const ak = a[k] ?? 0, x = s.w[k];
    if (!ak || !x.g) continue;
    for (let i = 0; i < N; i++) est[i] += ak * x.sum[i]!;
    den += ak * x.g;
  }
  if ((usePrev || s.w.s.g === 0) && s.w.s.g < p.enough && s.w.p.g > 0) {
    const pg = Math.min(s.w.p.g, p.prevCap), ap = s.w.s.g === 0 ? 1 : p.prevA;
    for (let i = 0; i < N; i++) est[i] += (ap * s.w.p.sum[i]! * pg) / s.w.p.g;
    den += ap * pg;
  }
  if (den === 0) return null;
  for (let i = 0; i < N; i++) est[i] /= den;
  return est;
}
function predict(s: Sample, p: Params): Vec | null {
  const m = kernel(s, p.a, p, !(p.prevRatesOnly && p.b));
  if (!m || !p.b) return m;
  const r = kernel(s, p.b, p);
  if (!r || r[MIN]! <= 0) return m;
  const out = zero();
  for (let i = 0; i < N; i++) out[i] = (r[i]! / r[MIN]!) * m[MIN]!;
  out[MIN] = m[MIN]!;
  return out;
}
interface Score { err: number; minErr: number; n: number; w: number }
function score(xs: Sample[], f: (s: Sample) => Vec | null): Score {
  let err = 0, minErr = 0, w = 0, n = 0;
  for (const s of xs) {
    const e = f(s);
    if (!e) continue;
    err += s.tgtG * catErr(e, s.tgt);
    minErr += s.tgtG * ((e[MIN]! - s.tgt[MIN]!) / MIN_SD) ** 2;
    w += s.tgtG; n++;
  }
  return { err: err / w, minErr: minErr / w, n, w };
}
/** Compare models on the same samples: those every model can estimate. */
const common = (xs: Sample[]) => xs.filter((s) => s.legacy && (s.w.s.g > 0 || s.w.p.g > 0));

/** Games this season after which no past season is used (owner's rule; see the cutoff curve in docs/recent-form.md). */
const ENOUGH = 30;
const GRID = [0, 0.25, 0.5, 1, 2, 4, 8, 16, 32];
function fit(xs: Sample[], keys: W[], base: Params, useB: boolean): Params {
  // coordinate descent on a log grid, season weight fixed at 1 (only ratios matter), a few passes
  let best: Params = JSON.parse(JSON.stringify(base));
  let bestErr = score(xs, (s) => predict(s, best)).err;
  for (let pass = 0; pass < 4; pass++) {
    for (const which of useB ? (["a", "b"] as const) : (["a"] as const)) {
      for (const k of keys) {
        if (k === "s") continue;
        for (const g of GRID) {
          const cand: Params = JSON.parse(JSON.stringify(best));
          (cand[which] ??= {})[k] = g;
          const e = score(xs, (s) => predict(s, cand)).err;
          if (e < bestErr - 1e-9) { bestErr = e; best = cand; }
        }
      }
    }
  }
  return best;
}
const fmt = (x: number) => x.toFixed(3);
const report: Record<string, unknown> = {};

for (const horizon of ["week", "ros"] as const) {
  const all = samples(horizon);
  const xs = common(all);
  const odd = xs.filter((s) => s.week % 2 === 1), even = xs.filter((s) => s.week % 2 === 0);
  const keys: W[] = horizon === "week" ? ["l7", "l15", "s"] : ["l7", "l15", "l30", "s"];
  const base: Params = { a: { l7: 1, l15: 1, l30: horizon === "ros" ? 1 : 0, s: 1 }, prevA: 0.1, prevCap: 40, enough: 10 };
  const seasonP: Params = { a: { s: 1 }, prevA: 0.1, prevCap: 40, enough: 10 };

  // previous-season rule (weight per game relative to the season's, and the season length after which it is dropped), fitted on
  // all samples with the model fitted so far; then the model is refitted with it. Two rounds.
  const prevRows: { prevA: number; enough: number; err: number }[] = [];
  let prevRule = { prevA: 0.1, enough: 10, prevCap: 40 };
  for (let round = 0; round < 2; round++) {
    const model = fit(xs, keys, { ...base, ...prevRule, b: { ...base.a } }, true);
    let bestErr = Infinity;
    prevRows.length = 0;
    for (const enough of [1, 3, 5, 8, 10, 15, 20, 25, 30, 40, 60, 99]) for (const prevA of [0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 1, 2]) {
      const e = score(xs, (s) => predict(s, { ...model, prevA, enough })).err;
      prevRows.push({ prevA, enough, err: +e.toFixed(4) });
      if (e < bestErr) { bestErr = e; prevRule = { prevA, enough, prevCap: 40 }; }
    }
  }
  const curve: Record<string, unknown>[] = [];
  for (const prevRatesOnly of [false, true]) {
    const model = fit(xs, keys, { ...base, ...prevRule, b: { ...base.a }, prevRatesOnly }, true);
    for (const enough of [1, 5, 10, 15, 20, 25, 30, 40, 60, 99]) {
      let best = Infinity, bestA = 0;
      for (const prevA of [0.05, 0.1, 0.2, 0.35, 0.5, 1, 2]) {
        const e = score(xs, (s) => predict(s, { ...model, prevA, enough, prevRatesOnly })).err;
        if (e < best) { best = e; bestA = prevA; }
      }
      curve.push({ prevRatesOnly, enough, prevA: bestA, err: +best.toFixed(4), a: JSON.stringify(model.a), b: JSON.stringify(model.b) });
    }
  }
  console.table(curve);
  // The owner's rule: no past season once this season has enough games. The curve has no knee (last season keeps helping a
  // little all year), so the cutoff is a choice: ENOUGH games, with the per-game weight measured at that cutoff.
  prevRule = { prevA: (curve.find((r) => !r.prevRatesOnly && r.enough === ENOUGH)!.prevA as number), enough: ENOUGH, prevCap: 40 };
  const fitDirect = fit(xs, keys, { ...base, ...prevRule }, false);
  const fitMin = fit(xs, keys, { ...fitDirect, b: { ...fitDirect.a } }, true);
  // honesty check: fit on one half, score on the other
  const cv = (useB: boolean) => {
    const f1 = fit(odd, keys, { ...base, ...prevRule, ...(useB ? { b: { ...base.a } } : {}) }, useB);
    const f2 = fit(even, keys, { ...base, ...prevRule, ...(useB ? { b: { ...base.a } } : {}) }, useB);
    const a = score(even, (s) => predict(s, f1)), b = score(odd, (s) => predict(s, f2));
    return (a.err * a.w + b.err * b.w) / (a.w + b.w);
  };
  const legacy = score(xs, (s) => s.legacy);
  // roto's projection before #45: the three-season estimate blended with the season to date, weight games / (games + 30)
  const roto = score(xs, (s) => {
    if (!s.legacy || s.w.s.g === 0) return s.legacy;
    const w = s.w.s.g / (s.w.s.g + 30), out = zero();
    for (let i = 0; i < N; i++) out[i] = (1 - w) * s.legacy[i]! + (w * s.w.s.sum[i]!) / s.w.s.g;
    return out;
  });
  const season = score(xs, (s) => predict(s, { ...seasonP, ...prevRule }));
  const direct = score(xs, (s) => predict(s, fitDirect));
  const minutes = score(xs, (s) => predict(s, fitMin));
  const res = {
    samples: xs.length, prevRule, prevRows: [...prevRows].sort((a, b) => a.err - b.err).slice(0, 8),
    legacy, roto, season, direct: { params: fitDirect, ...direct, holdout: cv(false) }, minutes: { params: fitMin, ...minutes, holdout: cv(true) },
  };
  // error by role change (season to date vs last 7 days minutes) and by games in the last 7 days
  const bucket = (f: (s: Sample) => string) => {
    const out: Record<string, { n: number; legacy: string; season: string; minutes: string }> = {};
    const keys2 = [...new Set(xs.map(f))].sort();
    for (const k of keys2) {
      const ys = xs.filter((s) => f(s) === k);
      out[k] = { n: ys.length, legacy: fmt(score(ys, (s) => s.legacy).err), season: fmt(score(ys, (s) => predict(s, { ...seasonP, ...prevRule })).err), minutes: fmt(score(ys, (s) => predict(s, fitMin)).err) };
    }
    return out;
  };
  const mpg = (a: Agg) => (a.g ? a.sum[MIN]! / a.g : NaN);
  (res as Record<string, unknown>).byRoleChange = bucket((s) => {
    const d = Math.abs(mpg(s.w.l15) - (s.w.s.g >= ENOUGH ? mpg(s.w.s) : s.prevMpg));
    return !(d >= 0) ? "a: no l15 games" : d < 4 ? "b: <4 mpg" : d < 8 ? "c: 4-8 mpg" : "d: 8+ mpg";
  });
  (res as Record<string, unknown>).byL7Games = bucket((s) => `games in last 7: ${Math.min(s.w.l7.g, 4)}${s.w.l7.g >= 4 ? "+" : ""}`);
  report[horizon] = res;
  console.log(`\n== ${horizon === "week" ? "pickups: next week" : "trades: rest of season"} (${xs.length} player-weeks)`);
  console.log(`previous season: weight ${prevRule.prevA} x min(games, 40), only while the season has < ${prevRule.enough} games`);
  console.log(`legacy (3 seasons)      err ${fmt(legacy.err)}  min ${fmt(legacy.minErr)}`);
  console.log(`roto blend (k = 30)     err ${fmt(roto.err)}  min ${fmt(roto.minErr)}`);
  console.log(`season to date          err ${fmt(season.err)}  min ${fmt(season.minErr)}`);
  console.log(`blend  ${JSON.stringify(fitDirect.a)}  err ${fmt(direct.err)} (holdout ${fmt(res.direct.holdout)})  min ${fmt(direct.minErr)}`);
  console.log(`minutes a=${JSON.stringify(fitMin.a)} b=${JSON.stringify(fitMin.b)}  err ${fmt(minutes.err)} (holdout ${fmt(res.minutes.holdout)})  min ${fmt(minutes.minErr)}`);
  console.log("by role change |l15 - season mpg|:", res.byRoleChange);
  console.log("by games in last 7:", (res as Record<string, unknown>).byL7Games);
}

// --- role-change threshold: how often does a minutes change in a window persist into next week?
{
  const xs = samples("week");
  const mpg = (a: Agg) => (a.g ? a.sum[MIN]! / a.g : NaN);
  const rows: Record<string, unknown>[] = [];
  // l7 / l15: the window against the season to date (or last season while the season is young);
  // s: a young season (5+ games, under ENOUGH) against last season. Issue #60: also 1 to 4 games this season against last season
  // (games = "1-4"), to see whether the flag holds for a player back with one or two games.
  for (const [win, minG, maxG] of [["l7", 2, 999], ["l15", 4, 999], ["s", 5, 999], ["s", 1, 4], ["s", 1, 1], ["s", 2, 4]] as const) {
    for (const T of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]) {
      let n = 0, persist = 0, nPrev = 0, persistPrev = 0;
      for (const s of xs) {
        if (s.w[win].g < minG || s.w[win].g > maxG) continue;
        const to = mpg(s.w[win]), next = s.tgt[MIN]!;
        if (win !== "s" && s.w.s.g >= ENOUGH) { // compare with the season to date
          const from = mpg(s.w.s);
          if (Math.abs(to - from) < T) continue;
          n++; if (Math.abs(next - to) < Math.abs(next - from)) persist++;
        } else if (s.prevMpg > 0 && s.w.s.g < ENOUGH) { // young season: compare with last season
          const from = s.prevMpg;
          if (Math.abs(to - from) < T) continue;
          nPrev++; if (Math.abs(next - to) < Math.abs(next - from)) persistPrev++;
        }
      }
      rows.push({ window: win, games: maxG < 999 ? `${minG}-${maxG}` : `${minG}+`, threshold: T, n, persist: n ? +(persist / n).toFixed(3) : null, nVsLastSeason: nPrev, persistVsLastSeason: nPrev ? +(persistPrev / nPrev).toFixed(3) : null });
    }
  }
  report.roleChange = rows;
  console.log("\n== role change: share of flagged player-weeks whose next-week minutes are nearer the window than the baseline");
  console.table(rows);
}
console.log("category sds:", CAT_SD.map(fmt).join(" "), "minutes sd", fmt(MIN_SD));
if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 1));
