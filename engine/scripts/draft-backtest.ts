/**
 * Draft help back-test (ANA-11, ADR 0005). Usage: bun scripts/draft-backtest.ts <snapshot.json> [leagues per season pair] [points]
 *
 * For each season pair (Y, Y+1) in the data: value every player as draft help would before opening night of Y+1 (seasons up to Y
 * only), then draft 12-team, 13-spot snake leagues. Eleven leaguemates take one of the best few left by plain value (the
 * nightly rankings' method); the twelfth team (a different seat each league) drafts by one of three methods, every method
 * facing the same random draws:
 *   plain     the best available by plain value (equal category weights)
 *   measured  the best available by measured value (the draft help shortlist's first name)
 *   help      draft help's top choice (the per-pick simulation)
 * Each finished league is then scored on what the players really did in Y+1 (per-game lines, games played as a share of the
 * team's games): the team against its eleven leaguemates over simulated weeks with the measured luck.
 * Reported: mean week win chance (and categories won a week) per method, and each method's gain over plain with its noise
 * (paired by league).
 */
import { readFileSync } from "node:fs";
import type { Snapshot, SnapshotPlayer } from "../src/snapshot";
import { draftHelp, draftValues, snakeTeam } from "../src/draft";
import { anyTotals, baseOf, neededStats, parseWeights, simulateAny, simulatePoints, STANDARD_NINE } from "../src/anycat";
import { DEFAULT_PICK_WEIGHTS, mulberry32, pickIndex } from "../src/simulate";
import { startYear, seasonLabel } from "../src/history";

const snap = JSON.parse(readFileSync(process.argv[2] ?? "../skills/team-check/data/snapshot.json", "utf8")) as Snapshot;
const LEAGUES = Number(process.argv[3] ?? 24);
const POINTS = process.argv[4] === "points";
const TEAMS = 12, SPOTS = 13, GAMES = 3.4;
const scoring = { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 };
const league = POINTS ? { teams: TEAMS, roster_spots: SPOTS, scoring } : { teams: TEAMS, roster_spots: SPOTS, format: "h2h_one_win" };
const codes = POINTS ? Object.keys(parseWeights(scoring)) : [...STANDARD_NINE];
const weights = POINTS ? parseWeights(scoring) : undefined;
const needed = neededStats(codes);

const seasons = [...new Set(snap.players.flatMap((p) => p.seasons.map((s) => s.season)))].sort();
const pairs = seasons.slice(0, -1).map((y, i) => [y, seasons[i + 1]!] as const);

function preseason(y: string): Snapshot {
  const players: SnapshotPlayer[] = snap.players
    .map((p) => ({ id: p.id, name: p.name, ...(p.aliases ? { aliases: p.aliases } : {}), ...(p.team ? { team: p.team } : {}), seasons: p.seasons.filter((s) => s.season <= y) }))
    .filter((p) => p.seasons.length > 0);
  return { version: 1, generated_at: `${startYear(y) + 1}-10-01T00:00:00Z`, reference_season: y, players };
}

type Method = "plain" | "measured" | "help";
const METHODS: Method[] = ["plain", "measured", "help"];
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs: number[]) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length); };

for (const [y, next] of pairs) {
  const pre = preseason(y);
  const V = draftValues({ league, reference: y }, pre);
  const teamGames = next === seasonLabel(startYear(seasons.at(-1)!)) ? Math.max(...snap.players.map((p) => p.seasons.find((s) => s.season === next)?.gp ?? 0)) : 82;
  // What each player really did in Y+1.
  const actual = new Map<number, { base: ReturnType<typeof baseOf>; avail: number }>();
  for (const p of snap.players) {
    const s = p.seasons.find((x) => x.season === next && x.gp > 0);
    if (!s) continue;
    try { actual.set(p.id, { base: baseOf({ ...s.averages, min: s.averages.min ?? s.mpg }, needed), avail: Math.min(1, s.gp / teamGames) }); } catch { /* missing stat */ }
  }
  const byPlain = [...V.players].sort((a, b) => b.plain - a.plain);
  const byMeas = [...V.players].sort((a, b) => b.measured - a.measured);
  const res: Record<Method, { win: number[]; cat: number[] }> = { plain: { win: [], cat: [] }, measured: { win: [], cat: [] }, help: { win: [], cat: [] } };
  const t0 = Date.now();
  for (let l = 0; l < LEAGUES; l++) {
    const seat = l % TEAMS;
    for (const m of METHODS) {
      const gone = new Set<number>();
      const picks: string[] = [];
      const rosters: number[][] = Array.from({ length: TEAMS }, () => []);
      for (let k = 0; k < TEAMS * SPOTS; k++) {
        const t = snakeTeam(k, TEAMS);
        let id: number;
        if (t !== seat) {
          const rand = mulberry32(100003 * (l + 1) + k);
          const top = []; for (const p of byPlain) { if (!gone.has(p.id)) top.push(p); if (top.length === DEFAULT_PICK_WEIGHTS.length) break; }
          id = top[pickIndex(top.length, DEFAULT_PICK_WEIGHTS, rand)]!.id;
        } else if (m === "plain") id = byPlain.find((p) => !gone.has(p.id))!.id;
        else if (m === "measured") id = byMeas.find((p) => !gone.has(p.id))!.id;
        else {
          const o = draftHelp({ league, reference: y, draft: { my_slot: seat + 1, picks, candidates: 8, leagues: 40, weeks: 80, seed: l + 1 } } as never, pre);
          id = V.players.find((p) => p.name === o.top_choice && !gone.has(p.id))!.id;
        }
        gone.add(id); rosters[t]!.push(id);
        picks.push(V.players.find((p) => p.id === id)!.name);
      }
      const tot = (r: number[]) => anyTotals(r.map((id) => { const a = actual.get(id); return { base: a?.base ?? baseOf({ pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, fg_pct: 0, ft_pct: 0, turnovers: 0, fga: 0, fta: 0, min: 0 }, []), games: GAMES * (a?.avail ?? 0), value: 0 }; }), SPOTS);
      const me = tot(rosters[seat]!), opps = rosters.filter((_, i) => i !== seat).map(tot);
      if (weights) {
        res[m].win.push(100 * simulatePoints(me, opps, weights, { weeks: 2000, seed: l + 1, slots: SPOTS }).weekWin);
      } else {
        const r = simulateAny(me, opps, codes, { weeks: 2000, seed: l + 1, slots: SPOTS });
        res[m].win.push(100 * r.weekWin);
        res[m].cat.push(Object.values(r.categories).reduce((s, x) => s + x, 0));
      }
    }
  }
  console.log(`\n=== values on ${y} (pre-season), scored on ${next} (${teamGames} team games), ${LEAGUES} leagues, ${POINTS ? "points" : "9-cat one win"}, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  for (const m of METHODS) {
    const gain = res[m].win.map((x, i) => x - res.plain.win[i]!);
    const line = `${m.padEnd(9)} week win ${mean(res[m].win).toFixed(1)}%` + (res[m].cat.length ? `  cats won ${mean(res[m].cat).toFixed(2)}/9` : "")
      + (m === "plain" ? "" : `  gain vs plain ${mean(gain).toFixed(1)} ± ${se(gain).toFixed(1)} pts`);
    console.log(line);
  }
  const hm = res.help.win.map((x, i) => x - res.measured.win[i]!);
  console.log(`help vs measured: ${mean(hm).toFixed(1)} ± ${se(hm).toFixed(1)} pts`);
}
