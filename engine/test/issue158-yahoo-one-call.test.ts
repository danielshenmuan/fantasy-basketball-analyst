/**
 * Issues #158 / #159: a Yahoo matchup goes from Yahoo to the engine in one call, with nothing copied by the chat model; a
 * matchup player with no positions stops the run; games played are counted, not estimated. Made-up league, no real Yahoo data.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { handle } from "../src/yahoo/server";
import { sources } from "../src/yahoo/analysis";
import { gamesPlayed, perGame } from "../src/yahoo/map";
import { runTool, type Getter } from "../src/yahoo/tools";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const START = "2026-11-30", END = "2026-12-13";
const add = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const days: Record<string, string[]> = {};
for (let d = START, i = 0; d <= "2026-12-27"; d = add(d, 1), i++) days[d] = TEAMS.filter((_, t) => (i + t) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.2, td_rate: 0, min: 30 });
const snapshot = {
  version: 1, generated_at: "2026-12-10T06:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % 6], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
} as unknown as Snapshot;
const order = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "Util", "Util", "BN", "BN", "BN"];
const ELIG = ["PG", "SG", "PG", "SF", "PF", "SF", "C", "C", "PG", "SF", "SG", "PF", "C"];
const ME = "466.l.1001.t.3", OPP = "466.l.1001.t.7";
const IDX = { [ME]: order.slice(10, 23), [OPP]: order.slice(24, 37) } as Record<string, number[]>;
const nameOf = (key: string, i: number) => fixture[IDX[key]![i]!]!.name;

interface Opt { slots?: (key: string, date: string) => string[]; noPositions?: [string, number]; out?: [string, number]; stats?: (key: string, i: number, date: string) => number }
const team = (key: string, date: string, o: Opt, withStats = false) => ({
  team_key: key, name: key === ME ? "Test Team A" : "Test Team G",
  roster: { players: { player: IDX[key]!.map((ix, i) => ({
    player_key: `466.p.${ix + 1}`, name: { full: fixture[ix]!.name }, editorial_team_abbr: TEAMS[ix % 6],
    ...(o.out?.[0] === key && o.out[1] === i ? { status: "O", status_full: "Out" } : {}),
    ...(o.noPositions?.[0] === key && o.noPositions[1] === i ? {} : { eligible_positions: { position: [ELIG[i], "Util"] } }),
    selected_position: { position: (o.slots?.(key, date) ?? SLOTS)[i] },
    ...(withStats ? { player_stats: { stats: { stat: [{ stat_id: 12, value: String(o.stats?.(key, i, date) ?? 10) }, { stat_id: 17, value: "0" }] } } } : {}),
  })) } },
});
const xml = (name: string) => parseYahooXml(readFileSync(join(import.meta.dir, "fixtures", "yahoo", name), "utf8")) as Any;

function yahoo(o: Opt = {}): Getter & { calls: string[] } {
  const calls: string[] = [];
  return { calls, async get<T>(path: string): Promise<T> {
    calls.push(path);
    const date = /date=(\d{4}-\d{2}-\d{2})/.exec(path)?.[1] ?? "";
    if (path.endsWith("/settings")) return xml("settings-full.xml") as T;
    if (path.endsWith("/game_weeks")) return xml("game-weeks-full.xml") as T;
    if (path.endsWith("/matchups")) return xml("team-matchups.xml") as T;
    if (path.includes("/scoreboard")) {
      const x = xml("scoreboard.xml");
      const t = x.fantasy_content.league.scoreboard.matchups.matchup[0].teams.team;
      t[0].team_remaining_games = { total: { completed_games: 50, live_games: 1, remaining_games: 9 } };
      t[0].roster_adds = { coverage_type: "week", coverage_value: 7, value: 1 };
      return x as T;
    }
    if (path.startsWith("/teams;")) return { fantasy_content: { teams: { team: [team(ME, date, o), team(OPP, date, o)] } } } as T;
    const key = /^\/team\/([^/]+)\//.exec(path)?.[1] ?? "";
    if (path.includes("/players/stats")) return { fantasy_content: { team: team(key, date, o, true) } } as T;
    if (path.includes("/roster")) return { fantasy_content: { team: team(key, date, o) } } as T;
    if (path.includes("/stats;type=date")) return xml(key === ME ? "day-stats.xml" : "day-stats-none.xml") as T;
    if (path.includes("/players;")) return xml("free-agents.xml") as T;
    throw new Error(`no fixture for ${path}`);
  } };
}

const real = { ...sources };
let state: "not_started" | "in_progress" | "final" = "in_progress";
beforeAll(() => {
  sources.snapshot = async () => ({ snapshot, bundled: false });
  sources.nbaDays = async (from, to, today) => ({ days: Object.fromEntries(Object.entries(days).filter(([d]) => d >= from && d <= to)), ...(today >= from && today <= to ? { today: state } : {}) });
  setSystemTime(new Date("2026-12-11T01:00:00Z")); // 8 PM ET on Dec 10
});
afterAll(() => { Object.assign(sources, real); setSystemTime(); });
const run = async (args: Any = {}, o: Opt = {}, st: typeof state = "in_progress") => {
  state = st;
  const y = yahoo(o);
  return { out: (await runTool("yahoo_analyze_matchup", { team_key: ME, ...args }, y)) as Any, calls: y.calls };
};
/** A different pair on the bench each day, so no day is a copy of the one before. */
const rotating = (_: string, date: string) => { const s = [...SLOTS]; if (Number(date.slice(8)) % 2) { s[8] = "BN"; s[12] = "Util"; } return s; };

describe("#158 a Yahoo matchup in one call", () => {
  test("every player on both sides reaches the engine with positions, the opponent and the live score included", async () => {
    const { out } = await run();
    const r = out.result;
    expect(out).toMatchObject({ found: true, analyzed: true, week_start: START, period_end: END, opponent_name: "Test Team G" });
    expect(r.matchup.rosters.you.length).toBe(13);
    expect(r.matchup.rosters.opponent.length).toBe(13);
    expect(r.matchup.so_far_counted).toBe(true);
    expect(JSON.stringify(r)).not.toContain("no positions were given");
    expect(r.matchup.daily.inputs.games_left.opponent).toBeGreaterThan(8); // only 2 UTIL slots a day without positions
    expect(out.attribution).toContain("Yahoo");
  });

  test("#140 games in progress: the score without today, games counted from today; all final: the full score, from tomorrow", async () => {
    const live = (await run()).out;
    expect(live.read).toMatchObject({ as_of: "2026-12-10", counted_from: "2026-12-10", live_score_used: "so_far_before_today" });
    expect(live.result.matchup.daily.inputs.live_score.you.pts).toBe(961); // 997 minus today's 36
    const { out, calls } = await run({}, {}, "final");
    expect(out.read).toMatchObject({ counted_from: "2026-12-11", live_score_used: "so_far" });
    expect(out.result.matchup.daily.inputs.live_score.you.pts).toBe(997);
    expect(calls.some((c) => c.includes("/stats;type=date") && !c.includes("/players/"))).toBe(false);
  });

  test("the lineups set on Yahoo are used day by day; a copy of the day before counts as not set", async () => {
    const set = (await run({}, { slots: rotating })).out;
    const all = ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
    expect(set.read.lineup_days).toEqual({ you: { set: all, not_set: [] }, opponent: { set: all, not_set: [] } });
    const idle = (await run({}, { slots: (k, d) => (k === OPP ? SLOTS : rotating(k, d)) })).out;
    expect(idle.read.lineup_days.you.set).toEqual(all);
    expect(idle.read.lineup_days.opponent).toEqual({ set: ["2026-12-10"], not_set: all.slice(1) });
  });

  test("an OUT player is asked about, and the answer is applied by name; a name on neither roster stops", async () => {
    const o: Opt = { out: [OPP, 0] };
    const q = (await run({}, o)).out.result.matchup.out_players;
    expect(q.question).toContain(nameOf(OPP, 0));
    const a = (await run({ players: [{ name: nameOf(OPP, 0), plays: false }] }, o)).out.result.matchup.out_players;
    expect(a.question).toBeUndefined();
    await expect(run({ players: [{ name: "Nobody Atall", plays: true }] })).rejects.toThrow("either roster");
  });

  test("streaming reads the free agents itself, with the adds left from Yahoo", async () => {
    const { out, calls } = await run({ streaming: true, cards: true });
    expect(calls.some((c) => c.includes("/players;status=FA;"))).toBe(true);
    expect(out.games.you.adds_used).toBe(1);
    expect(out.cards_html.matchup).toContain("<");
    expect(out.result.matchup.lineup_card).toBeUndefined();
  });

  test("a schedule that cannot be read falls back to the data file and says so", async () => {
    const keep = sources.nbaDays;
    sources.nbaDays = async () => { throw new Error("down"); };
    try { expect((await run()).out.notes.join(" ")).toContain("data file's schedule"); } finally { sources.nbaDays = keep; }
  });
});

describe("#158 no positions, no result", () => {
  test("a player Yahoo sends without positions stops the run by name", async () => {
    await expect(run({}, { noPositions: [OPP, 4] })).rejects.toThrow(nameOf(OPP, 4));
  });
  const league = { teams: 12, roster_spots: 13, slots: ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"], lineup_lock: "daily" as const };
  const side = (key: string) => IDX[key]!.map((ix, i) => ({ name: fixture[ix]!.name, positions: ELIG[i]! }));
  const request = (opponent: Any[], l: Any = league): AnalyzeInput => ({ league: l, roster: side(ME), matchup: { week_start: "2026-12-14", weeks: 300, opponent } });
  test("any host: the error names them all and says not to guess", () => {
    const bare = side(OPP).map((p) => ({ name: p.name }));
    expect(() => analyzeLeague(request(bare), snapshot)).toThrow(/No result.*opponent: .*Never guess/);
    for (const p of bare) expect(() => analyzeLeague(request(bare), snapshot)).toThrow(p.name);
  });
  test("injured-list players need none, and a league with no named slots is unchanged", () => {
    const il = side(OPP).map((p, i) => (i === 0 ? { name: p.name, status: "IL" } : p));
    expect(() => analyzeLeague(request(il), snapshot)).not.toThrow();
    const { slots: _s, ...plain } = league;
    expect(() => analyzeLeague(request(side(OPP).map((p) => ({ name: p.name })), plain), snapshot)).not.toThrow();
  });
  test("the connector shows that error as it is, not as a failed Yahoo read", async () => {
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((s: string) => { lines.push(s); return true; }) as typeof process.stdout.write;
    try { await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "yahoo_analyze_matchup", arguments: { team_key: ME } } }); } finally { process.stdout.write = write; }
    expect(lines.join("")).toContain("isError");
  });
});

describe("#159 games played", () => {
  test("starters with a stat line count; bench, injured list and all-zero lines do not", () => {
    const o: Opt = { stats: (_k, i) => (i === 1 ? 0 : 10), slots: () => { const s = [...SLOTS]; s[2] = "IL"; return s; } };
    expect(gamesPlayed({ fantasy_content: { team: team(ME, "2026-12-01", o, true) } })).toBe(8); // 10 starters, 1 sat out, 1 in IL
  });
  test("per game: counting stats only", () => {
    expect(perGame({ stl: 70, fg_pct: 0.47, points: 5 }, 56)).toEqual({ stl: 1.25 });
  });
  test("the one-call answer and yahoo_matchup both give played, Yahoo's count and per game", async () => {
    const { out } = await run();
    expect(out.games.you).toMatchObject({ played: 110, yahoo_completed: 50, live: 1, remaining: 9 }); // 10 starters x 11 days
    expect(out.games.you.per_game_played.stl).toBe(0.64);
    const y = yahoo();
    const m = (await runTool("yahoo_matchup", { team_key: ME, games_played: true }, y)) as Any;
    expect(m.games.you.played).toBe(110);
    const plain = (await runTool("yahoo_matchup", { team_key: ME }, yahoo())) as Any;
    expect(plain.games.you).toEqual({ yahoo_completed: 50, live: 1, remaining: 9, adds_used: 1 });
  });
});
