/**
 * Multi-day streaming plan (issue #44): what the step-by-step plan adds over the single best add and over no moves, on 2025-26
 * weeks. MEASURES only. Runs the real engine (analyzeLeague, matchup.daily.stream) on a snapshot built for each week from the
 * game export of calibration-backtest.ts (same data; export it as described there).
 *
 * Each week (full weeks from the sixth on): players with at least 15 games before the week, averaged over those games. A 10-team,
 * 13-player league is drafted snake-style by pre-week value (each pick among the best 3 left, seeded). Free-agent pool, by rule:
 * every player outside the 130 rostered, ranked by the same value; the streaming candidates are the best 15 of them whose team plays
 * that week. Each team is matched with the next (1-2, 3-4, ...) and both sides get a request: as of Monday, 10 lineup slots, no
 * positions, standard nine, both rosters fielded day by day, 4 adds left. The schedule is the days teams really played.
 *
 * Run:  bun scripts/stream-plan-backtest.ts games.csv [--out r.json] [--weeks-sim 10000] [--per-week 10] [--adds 4] [--effective same_day|next_day]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { mulberry32 } from "../src/simulate";
import type { Snapshot } from "../src/snapshot";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1]! : d; };
const file = args.find((a) => a.endsWith(".csv"))!;
const OUT = flag("--out", ""), SIMS = Number(flag("--weeks-sim", "10000")), PER_WEEK = Number(flag("--per-week", "10")), ADDS = Number(flag("--adds", "4"));
const EFFECTIVE = flag("--effective", "same_day") as "same_day" | "next_day";
const ONLY_WEEKS = Number(flag("--max-weeks", "99"));
const MIN_PRIOR_GAMES = 15, FIRST_WEEK_INDEX = 5, TEAMS = 10, ROSTER = 13, CANDIDATES = 15;

const [head, ...lines] = readFileSync(file, "utf8").trim().split("\n");
const cols = head!.split(",");
const KEYS = ["minutes", "fgm", "fga", "ftm", "fta", "fg3m", "fg3a", "oreb", "dreb", "ast", "stl", "blk", "turnovers", "pf", "pts", "reb"];
interface G { pid: number; date: string; week: string; team: string; v: Record<string, number> }
const mondayOf = (d: string) => { const t = new Date(d + "T00:00:00Z"); const k = (t.getUTCDay() + 6) % 7; return new Date(t.getTime() - k * 86400000).toISOString().slice(0, 10); };
const games: G[] = lines.map((l) => {
  const f = l.split(","); const o: Record<string, string> = {};
  cols.forEach((c, i) => (o[c] = f[i]!));
  const v: Record<string, number> = {};
  for (const c of KEYS) v[c] = Number(o[c]);
  return { pid: Number(o.player_id), date: o.game_date!, week: mondayOf(o.game_date!), team: o.team_abbr!, v };
}).sort((a, b) => a.date.localeCompare(b.date));
const weeks = [...new Set(games.map((g) => g.week))].sort();
const fullWeeks = weeks.filter((w) => new Set(games.filter((g) => g.week === w).map((g) => g.date)).size >= 6);
const byPlayer = new Map<number, G[]>();
for (const g of games) (byPlayer.get(g.pid) ?? byPlayer.set(g.pid, []).get(g.pid)!).push(g);
const dayList = (w: string) => Array.from({ length: 7 }, (_, i) => new Date(Date.parse(w + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10));
const name = (pid: number) => `Player ${pid}`;

function averages(gs: G[]) {
  const n = gs.length, s = (k: string) => gs.reduce((a, g) => a + g.v[k]!, 0) / n;
  const fgm = s("fgm"), fga = s("fga"), ftm = s("ftm"), fta = s("fta");
  const dd = gs.filter((g) => ["pts", "reb", "ast", "stl", "blk"].filter((k) => g.v[k]! >= 10).length >= 2).length / n;
  const td = gs.filter((g) => ["pts", "reb", "ast", "stl", "blk"].filter((k) => g.v[k]! >= 10).length >= 3).length / n;
  return { pts: s("pts"), reb: s("reb"), ast: s("ast"), stl: s("stl"), blk: s("blk"), fg3m: s("fg3m"), turnovers: s("turnovers"),
    oreb: s("oreb"), dreb: s("dreb"), pf: s("pf"), fg3a: s("fg3a"), dd_rate: dd, td_rate: td,
    fgm, fga, ftm, fta, fg_pct: fga ? fgm / fga : 0, ft_pct: fta ? ftm / fta : 0 };
}

interface Row { week: string; team: number; ms: number; no_moves: number; single: number; plan: number; over_single: number; over_none: number; adds_used: number; steps: { date: string; add: string; drop: string | null }[] }
const rows: Row[] = [];
const rand = mulberry32(44);

for (const w of fullWeeks.slice(FIRST_WEEK_INDEX, FIRST_WEEK_INDEX + ONLY_WEEKS)) {
  const days = dayList(w);
  const info = new Map<number, { avg: ReturnType<typeof averages>; gp: number; mpg: number; team: string; value: number }>();
  for (const [pid, gs] of byPlayer) {
    const prior = gs.filter((g) => g.date < w);
    if (prior.length < MIN_PRIOR_GAMES) continue;
    info.set(pid, { avg: averages(prior), gp: prior.length, mpg: prior.reduce((a, g) => a + g.v.minutes!, 0) / prior.length, team: prior[prior.length - 1]!.team, value: 0 });
  }
  const ids = [...info.keys()];
  const keys: [(a: ReturnType<typeof averages>) => number, number][] = [[(a) => a.pts, 1], [(a) => a.reb, 1], [(a) => a.ast, 1], [(a) => a.stl, 1], [(a) => a.blk, 1], [(a) => a.fg3m, 1], [(a) => a.turnovers, -1]];
  const st = keys.map(([f]) => { const xs = ids.map((i) => f(info.get(i)!.avg)); const m = xs.reduce((a, b) => a + b) / xs.length; return { m, s: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1 }; });
  for (const i of ids) { const p = info.get(i)!; p.value = keys.reduce((s, [f, sg], k) => s + sg * (f(p.avg) - st[k]!.m) / st[k]!.s, 0); }
  const ranked = ids.slice().sort((a, b) => info.get(b)!.value - info.get(a)!.value);
  // Snake draft, each pick among the best 3 left.
  const left = ranked.slice(), teams: number[][] = Array.from({ length: TEAMS }, () => []);
  for (let round = 0; round < ROSTER; round++) for (let k = 0; k < TEAMS; k++) {
    const t = round % 2 === 0 ? k : TEAMS - 1 - k;
    teams[t]!.push(left.splice(Math.floor(rand() * Math.min(3, left.length)), 1)[0]!);
  }
  const sched: Record<string, string[]> = {};
  for (const d of days) sched[d] = [...new Set(games.filter((g) => g.date === d).map((g) => g.team))].sort();
  const playsThisWeek = new Set(days.flatMap((d) => sched[d]!));
  const free = left.filter((p) => playsThisWeek.has(info.get(p)!.team)).slice(0, CANDIDATES);
  const snapshot: Snapshot = {
    version: 1, generated_at: w + "T00:00:00Z", reference_season: "2025-26",
    players: ids.map((pid) => { const p = info.get(pid)!; return { id: pid, name: name(pid), team: p.team, seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: p.avg }] }; }),
    schedule: { source: "backtest", days: sched },
  } as unknown as Snapshot;
  for (let t = 0; t < Math.min(TEAMS, PER_WEEK); t++) {
    const opp = t % 2 === 0 ? t + 1 : t - 1;
    const input: AnalyzeInput = {
      league: { teams: TEAMS, roster_spots: ROSTER, lineup_lock: "daily", adds_effective: EFFECTIVE },
      as_of: w,
      roster: teams[t]!.map((p) => ({ name: name(p) })),
      matchup: {
        week_start: w, lineup_slots: 10, weeks: SIMS, opponent: teams[opp]!.map((p) => ({ name: name(p) })),
        daily: { stream: { candidates: free.map((p) => ({ name: name(p) })), adds_left: ADDS } },
      },
    } as AnalyzeInput;
    const t0 = performance.now();
    const o = analyzeLeague(input, snapshot) as { matchup: { daily: { streaming: { baseline_week_win_pct: number; moves: { week_win_pct: number; delta_points: number }[] }; stream_plan: { single_add_week_win_pct: number; plan_week_win_pct: number; delta_points: number; gain_over_single_points: number; adds_used: number; steps: { date: string; add: string; drop: string | null }[] } } } };
    const ms = performance.now() - t0;
    const s = o.matchup.daily.streaming, p = o.matchup.daily.stream_plan;
    const top = s.moves[0];
    const singleDelta = top && top.delta_points > 0 ? top.delta_points : 0;
    rows.push({ week: w, team: t, ms, no_moves: s.baseline_week_win_pct, single: p.single_add_week_win_pct, plan: p.plan_week_win_pct,
      over_single: p.adds_used > 0 ? p.gain_over_single_points : 0, over_none: p.delta_points, adds_used: p.adds_used, steps: p.steps.map((x) => ({ date: x.date, add: x.add, drop: x.drop })) });
    void singleDelta;
    process.stderr.write(`${w} team ${t}: none ${s.baseline_week_win_pct} single ${p.single_add_week_win_pct} plan ${p.plan_week_win_pct} adds ${p.adds_used} ${(ms / 1000).toFixed(1)}s\n`);
  }
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const q = (xs: number[], p: number) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };
const dist = (xs: number[]) => ({ mean: +mean(xs).toFixed(2), p10: q(xs, 0.1), p25: q(xs, 0.25), median: q(xs, 0.5), p75: q(xs, 0.75), p90: q(xs, 0.9), max: Math.max(...xs) });
const helped = rows.filter((r) => r.adds_used > 0);
const summary = {
  requests: rows.length, weeks: new Set(rows.map((r) => r.week)).size, adds_left: ADDS, effective: EFFECTIVE, sims: SIMS,
  with_a_helpful_add: helped.length,
  gain_over_single: dist(rows.map((r) => r.over_single)),
  gain_over_single_when_a_add_helps: dist(helped.map((r) => r.over_single)),
  gain_over_none: dist(rows.map((r) => r.over_none)),
  single_over_none: dist(rows.map((r) => r.over_none - r.over_single)),
  plan_beats_single_pct: +(100 * rows.filter((r) => r.over_single > 0).length / rows.length).toFixed(1),
  plan_beats_single_by_1pt_pct: +(100 * rows.filter((r) => r.over_single >= 1).length / rows.length).toFixed(1),
  adds_used: { mean: +mean(rows.map((r) => r.adds_used)).toFixed(2), counts: [0, 1, 2, 3, 4].map((k) => rows.filter((r) => r.adds_used === k).length) },
  seconds_per_request: dist(rows.map((r) => +(r.ms / 1000).toFixed(2))),
};
console.log(JSON.stringify(summary, null, 1));
if (OUT) writeFileSync(OUT, JSON.stringify({ summary, rows }, null, 1));
