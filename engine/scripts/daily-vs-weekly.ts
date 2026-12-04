/**
 * Daily vs weekly week-win chance on realistic rosters (issue #33). MEASURES only; changes nothing.
 * Run: bun scripts/daily-vs-weekly.ts snapshot.json [--pairs 60] [--week 2026-11-23] [--sims 1500]
 * snapshot.json: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json (it has schedule.days).
 * For each random pair of 13-player rosters from the 150 best players it reports the weekly number, the daily number with only
 * your side fielded day by day (the old headline), and the daily number with both fielded day by day (now the headline),
 * once with a bare 10-starter lineup and once with positions and slots; plus games the bench adds on idle days.
 * Issue #46: also the consistency check (the daily simulation with both sides held to the weekly lineups vs the weekly number) and
 * the gap step by step. `--live` puts a live score in: as of Thursday, both sides' Mon-Thu games banked (per-game averages x games
 * of their first 10), `so_far.games_left` = each team's games from Friday on (Thursday's games already in the live score).
 */
import { readFileSync } from "node:fs";
import { analyze, type Snapshot } from "../src";
import { mulberry32 } from "../src/simulate";

const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1]! : d; };
const snap = JSON.parse(readFileSync(args.find((a) => a.endsWith(".json"))!, "utf8")) as Snapshot;
const PAIRS = Number(flag("--pairs", "60")), WEEK = flag("--week", "2026-11-23"), SIMS = Number(flag("--sims", "1500")), LIVE = args.includes("--live");
const dayOf = (n: number) => new Date(Date.parse(WEEK + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const sched = snap.schedule!.days!;
/** A live score as of Thursday: the first 10 players' games Monday to Thursday at their averages; games left from Friday. */
const liveOf = (xs: Snapshot["players"]) => {
  const t: Record<string, number> = { pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 };
  for (const p of xs.slice(0, 10)) {
    const a = latest(p).averages, g = [0, 1, 2, 3].filter((i) => (sched[dayOf(i)] ?? []).includes(p.team!)).length;
    t.pts! += a.pts * g; t.reb! += a.reb * g; t.ast! += a.ast * g; t.stl! += a.stl * g; t.blk! += a.blk * g; t.fg3m! += a.fg3m * g; t.tov! += a.turnovers * g;
    t.fgm! += a.fga * a.fg_pct * g; t.fga! += a.fga * g; t.ftm! += a.fta * a.ft_pct * g; t.fta! += a.fta * g;
  }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)]));
};
const gamesLeft: Record<string, number> = {};
for (let i = 4; i < 7; i++) for (const t of sched[dayOf(i)] ?? []) gamesLeft[t] = (gamesLeft[t] ?? 0) + 1;
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "UTIL", "UTIL", "UTIL"];
const latest = (p: Snapshot["players"][number]) => p.seasons[p.seasons.length - 1]!;
const score = (p: Snapshot["players"][number]) => { const a = latest(p).averages; return a.pts + 1.2 * a.reb + 1.5 * a.ast + 2 * a.stl + 2 * a.blk + a.fg3m; };
const pool = snap.players.filter((p) => latest(p).gp >= 20 && latest(p).mpg >= 20).sort((a, b) => score(b) - score(a)).slice(0, 150);
// Positions are not in the snapshot: a rough guess from the stat line, enough to give a realistic slot-fit problem.
const posOf = (p: Snapshot["players"][number]): string => {
  const a = latest(p).averages;
  if (a.reb >= 8.5 && a.ast < 4) return "C";
  if (a.reb >= 6.5 && a.ast < 3.5) return "PF,C";
  if (a.ast >= 6.5) return "PG";
  if (a.ast >= 4.5) return "PG,SG";
  if (a.reb >= 5.5) return "SF,PF";
  if (a.fg3m >= 2) return "SG,SF";
  return "SF";
};
const rand = mulberry32(33);
const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

interface R { W: number; D: number; S: number; yg: number; og: number; ygd: number; ogd: number; H: number; ok: boolean }
function run(pos: boolean) {
  const rs: R[] = [];
  const r2 = mulberry32(33);
  const sh = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r2() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
  for (let k = 0; k < PAIRS; k++) {
    const s = sh(pool.slice()).slice(0, 26);
    const side = (xs: typeof pool) => xs.map((p) => ({ name: p.name, ...(pos ? { positions: posOf(p) } : {}) }));
    const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const, ...(pos ? { slots: SLOTS } : {}) };
    const so_far = LIVE ? { so_far: { games_left: gamesLeft, you: liveOf(s.slice(0, 13)), opponent: liveOf(s.slice(13)) } } : {};
    const o = analyze({ league, roster: side(s.slice(0, 13)), matchup: { week_start: WEEK, weeks: SIMS, ...(pos ? {} : { lineup_slots: 10 }), opponent: side(s.slice(13)), daily: {}, ...so_far }, as_of: LIVE ? dayOf(3) : WEEK } as never, snap).matchup!;
    const c = o.daily!.compare_with_weekly;
    rs.push({ W: c.weekly_week_win_pct, D: c.you_only_daily_week_win_pct!, S: c.daily_week_win_pct, yg: c.your_games.weekly_lineup, ygd: c.your_games.from_bench, og: c.opponent_games!.weekly_lineup, ogd: c.opponent_games!.from_bench, H: c.weekly_lineups_week_win_pct, ok: c.consistent });
  }
  return rs;
}
for (const pos of [false, true]) {
  const rs = run(pos);
  console.log(`\n== ${pos ? "positions + slots" : "10 starters, no positions"}; week ${WEEK}${LIVE ? ", live score as of Thursday" : ""}; ${rs.length} pairs ==`);
  console.log(`consistency (#46): held to the weekly lineups H-W mean ${mean(rs.map((r) => r.H - r.W)).toFixed(1)}, mean abs ${mean(rs.map((r) => Math.abs(r.H - r.W))).toFixed(1)}, largest ${Math.max(...rs.map((r) => Math.abs(r.H - r.W)))}; inconsistent pairs ${rs.filter((r) => !r.ok).length} of ${rs.length}`);
  console.log(`mean weekly ${mean(rs.map((r) => r.W)).toFixed(1)}  daily(you only) ${mean(rs.map((r) => r.D)).toFixed(1)}  daily(both) ${mean(rs.map((r) => r.S)).toFixed(1)}`);
  console.log(`mean |edge| weekly ${mean(rs.map((r) => Math.abs(r.W - 50))).toFixed(1)}  daily(you only) ${mean(rs.map((r) => Math.abs(r.D - 50))).toFixed(1)}  daily(both) ${mean(rs.map((r) => Math.abs(r.S - 50))).toFixed(1)}`);
  console.log(`bench games added: you +${mean(rs.map((r) => r.ygd)).toFixed(2)}, opponent +${mean(rs.map((r) => r.ogd)).toFixed(2)} (weekly lineup games ${mean(rs.map((r) => r.yg)).toFixed(1)} / ${mean(rs.map((r) => r.og)).toFixed(1)})`);
  console.log(`source 1, your bench fills idle days: D-W = ${mean(rs.map((r) => r.D - r.W)).toFixed(1)} pts   (mean abs ${mean(rs.map((r) => Math.abs(r.D - r.W))).toFixed(1)})`);
  console.log(`source 2, opponent bench fills too:   S-D = ${mean(rs.map((r) => r.S - r.D)).toFixed(1)} pts   (mean abs ${mean(rs.map((r) => Math.abs(r.S - r.D))).toFixed(1)})`);
  console.log(`net gap S-W ${mean(rs.map((r) => r.S - r.W)).toFixed(1)} pts (mean abs ${mean(rs.map((r) => Math.abs(r.S - r.W))).toFixed(1)}); largest |D-W| ${Math.max(...rs.map((r) => Math.abs(r.D - r.W)))}`);
  const big = rs.filter((r) => r.D - r.W >= 20).length;
  console.log(`pairs where D-W >= 20 pts: ${big} of ${rs.length}`);
}
