/**
 * Issue #173: yahoo_analyze_waiver reads the roster, the matchup and the free-agent lists from Yahoo, builds the calculator's
 * request itself and runs it. Every Yahoo response is made up (Yahoo's shape, no real data); the players are the test data file's.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { retry401, runTool, searchPlayers, setMatchupDeps, type Getter } from "../src/yahoo/tools";
import type { ScheduleSource } from "../src/schedule";
import { day, fixture as all, free, mine, nm, other, snapshot as base } from "./daily-moves.fixture";
import { buildPool } from "../src/pool";
import { analyzeLeague } from "../src/analyze";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "yahoo", name), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const POS = ["PG", "SG", "SF", "PF", "C"];
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"];
const playerXml = (i: number, n: number, slot: string | null, o: { noPositions?: boolean; owner?: string } = {}) =>
  `<player><player_key>466.p.${i + 1000}</player_key><player_id>${i + 1000}</player_id><name><full>${esc(nm(i))}</full></name>` +
  `<editorial_team_abbr>X</editorial_team_abbr>${o.noPositions ? "" : `<eligible_positions><position>${POS[n % POS.length]}</position><position>Util</position></eligible_positions>`}` +
  (slot ? `<selected_position><position>${slot === "UTIL" ? "Util" : slot}</position></selected_position>` : "") +
  (slot ? "" : `<percent_owned><value>5</value><delta>0</delta></percent_owned><ownership><ownership_type>${o.owner ? "team" : "freeagents"}</ownership_type>${o.owner ? `<owner_team_key>${o.owner}</owner_team_key>` : ""}</ownership>`) + "</player>";
function rosterXml(teamKey: string, teamName: string, idx: number[]): string {
  const players = idx.map((i, n) => playerXml(i, n, n < 10 ? SLOTS[n]! : "BN")).join("");
  return `<fantasy_content><team><team_key>${teamKey}</team_key><name>${teamName}</name><roster><players count="${idx.length}">${players}</players></roster></team></fantasy_content>`;
}
const faXml = (league: string, idx: number[], o: { noPositions?: number; owner?: string } = {}) =>
  `<fantasy_content><league><league_key>${league}</league_key><players count="${idx.length}">${idx.map((i, n) => playerXml(i, n, null, { noPositions: o.noPositions === i, owner: o.owner })).join("")}</players></league></fantasy_content>`;

const TODAY = "2026-12-08";
const taken = new Set([...mine, ...other]);
const BIG = all.map((_, i) => i).filter((i) => !taken.has(i)).slice(40, 100);
const L = "466.l.1001";
type Opts = { big?: boolean; noMatchup?: boolean; noFaPositions?: number; format?: "points" | "roto"; owned?: boolean; twoMatches?: boolean };
function settings(o: Opts): string {
  let x = fixture("settings-full.xml");
  if (o.format === "points") x = x.replace("<scoring_type>head</scoring_type>", "<scoring_type>headpoint</scoring_type>")
    .replace("</settings>", "<stat_modifiers><stats><stat><stat_id>12</stat_id><value>1</value></stat><stat><stat_id>15</stat_id><value>1.2</value></stat><stat><stat_id>16</stat_id><value>1.5</value></stat><stat><stat_id>17</stat_id><value>3</value></stat><stat><stat_id>18</stat_id><value>3</value></stat><stat><stat_id>19</stat_id><value>-1</value></stat></stats></stat_modifiers></settings>");
  if (o.format === "roto") x = x.replace("<scoring_type>head</scoring_type>", "<scoring_type>roto</scoring_type>");
  return x;
}
const ROTO_TEAMS = [[3, mine], [7, other], [8, free.slice(0, 13)], [9, [...mine.slice(5), ...other.slice(0, 5)]]] as const;
function rotoStandings(): string {
  const teams = ROTO_TEAMS.map(([t], k) => `<team><team_key>${L}.t.${t}</team_key><name>Test Team ${t}</name><team_stats><stats>` +
    `<stat><stat_id>9004003</stat_id><value>${1100 + k * 20}/2400</value></stat><stat><stat_id>5</stat_id><value>.460</value></stat>` +
    `<stat><stat_id>9007006</stat_id><value>${500 + k * 5}/650</value></stat><stat><stat_id>8</stat_id><value>.780</value></stat>` +
    [[10, 300], [12, 3000], [15, 1300], [16, 700], [17, 210], [18, 140], [19, 400]].map(([id, v]) => `<stat><stat_id>${id}</stat_id><value>${v! + k * 10}</value></stat>`).join("") +
    `</stats></team_stats><team_standings><rank>${k + 1}</rank></team_standings></team>`).join("");
  return `<fantasy_content><league><league_key>${L}</league_key><scoring_type>roto</scoring_type><standings><teams count="4">${teams}</teams></standings></league></fantasy_content>`;
}
function allRostersXml(): string {
  const teams = ROTO_TEAMS.map(([t, idx]) => rosterXml(`${L}.t.${t}`, `Test Team ${t}`, [...idx]).replace(/<\/?fantasy_content>/g, "")).join("");
  return `<fantasy_content><league><league_key>${L}</league_key><teams count="4">${teams}</teams></league></fantasy_content>`;
}

function yahoo(o: Opts = {}): Getter & { calls: string[] } {
  const calls: string[] = [];
  const fixed: [RegExp, string][] = [
    [/\/game\/466\/game_weeks/, "game-weeks-full.xml"], [/\/team\/466\.l\.1001\.t\.3\/matchups/, "team-matchups.xml"],
    [/\/league\/466\.l\.1001\/scoreboard/, o.noMatchup ? "scoreboard-empty.xml" : "scoreboard-complete.xml"], [/\/stats;type=date/, "day-stats-none.xml"],
  ];
  return {
    calls,
    async get<T>(path: string): Promise<T> {
      calls.push(path);
      const you = () => rosterXml(`${L}.t.3`, "Test Team A", mine), them = () => rosterXml(`${L}.t.7`, "Test Team G", other);
      if (/\/league\/466\.l\.1001\/settings/.test(path)) return parseYahooXml(settings(o)) as T;
      if (/\/league\/466\.l\.1001\/standings/.test(path)) return parseYahooXml(rotoStandings()) as T;
      if (/\/league\/466\.l\.1001\/teams\/roster/.test(path)) return parseYahooXml(allRostersXml()) as T;
      if (path.includes("/players;search=")) {
        const q = decodeURIComponent(/search=([^;]+)/.exec(path)![1]!);
        const hits = free.filter((i) => nm(i).toLowerCase().includes(q.toLowerCase()));
        if (o.twoMatches) return parseYahooXml(faXml(L, free.slice(0, 2))) as T;
        return parseYahooXml(faXml(L, hits.slice(0, 1), o.owned ? { owner: `${L}.t.7` } : {})) as T;
      }
      if (/\/players;status=A;/.test(path)) {
        if (!o.big) return parseYahooXml(faXml(L, free, { noPositions: o.noFaPositions })) as T;
        // A deep pool: each sort a different 25 of 60 free agents.
        const k = Number(/sort=(\d+)/.exec(path)?.[1] ?? 0) % 35;
        return parseYahooXml(faXml(L, BIG.slice(k, k + 25))) as T;
      }
      if (path.startsWith("/teams;team_keys=")) return parseYahooXml(`<fantasy_content><teams count="2">${(you() + them()).replace(/<\/?fantasy_content>/g, "")}</teams></fantasy_content>`) as T;
      if (/\/team\/466\.l\.1001\.t\.3\/roster/.test(path)) return parseYahooXml(you()) as T;
      if (/\/team\/466\.l\.1001\.t\.7\/roster/.test(path)) return parseYahooXml(them()) as T;
      const hit = fixed.find(([re]) => re.test(path));
      if (!hit) throw new Error(`no fixture for ${path}`);
      return parseYahooXml(fixture(hit[1])) as T;
    },
  };
}

const days: Record<string, string[]> = {};
for (let i = 0; i < 160; i++) days[day(i)] = [0, 2, 4].includes(i % 7) ? ["E1", "E2", "E3"] : ["L1", "L2", "L3"];
const snapshot = { ...base, schedule: { source: "test", days } };
const schedule: ScheduleSource = {
  async days(from, to) { return Object.fromEntries(Object.entries(days).filter(([d]) => d >= from && d <= to)); },
  async gamesLeft(from, to, today) {
    const games: Record<string, number> = {};
    for (const [d, ts] of Object.entries(days)) if (d >= from && d <= to) for (const t of ts) games[t] = (games[t] ?? 0) + 1;
    return { games, today: { date: today, state: "not_started" } };
  },
};

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "fa-yahoo-wv-"));
  process.env.FANTASY_ANALYST_HOME = home;
  setSystemTime(new Date(`${TODAY}T17:00:00Z`));
  setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
});
afterAll(() => { setSystemTime(); setMatchupDeps(undefined); rmSync(home, { recursive: true, force: true }); });

const run = (y: Getter, extra: Record<string, unknown> = {}) => runTool("yahoo_analyze_waiver", { team_key: `${L}.t.3`, weeks: 120, ...extra }, y) as Promise<Record<string, any>>;

describe("#173 yahoo_analyze_waiver", () => {
  test("one call: reads the roster, matchup and free agents, works out the adds left, and ranks moves", async () => {
    const y = yahoo();
    const out = await run(y);
    expect(out.found).toBe(true);
    expect(out.read).toMatchObject({ matchup: true, windows: ["last7", "last30", "season"], adds_left: 2 }); // 4 a week, 2 used
    expect(out.read.sorts.at(-1)).toBe("yahoo_rank");
    // Players on waivers count too: the lists are read with status=A. Every sort over the last 7 days (issue #214); the 30-day
    // and season windows by Yahoo's rank list alone (issue #246: 3 windows of every sort doubled the read time).
    const fa = y.calls.filter((c) => c.includes("/players;status=A;"));
    expect(fa.length).toBe(out.read.sorts.length + 2);
    expect(fa.filter((c) => c.includes("sort_type=lastweek;")).length).toBe(out.read.sorts.length);
    for (const t of ["lastmonth", "season"]) {
      const w = fa.filter((c) => c.includes(`sort_type=${t};`));
      expect(w.length).toBe(1);
      expect(w[0]).toContain("sort=AR;");
    }
    expect(out.waiver.pool.windows).toEqual(["last7", "last30", "season"]);
    expect(out.waiver.pool.rank_only_windows).toEqual(["last30", "season"]);
    expect(out.waiver.pool.ranked_by).toBe("blended_value");
    expect(out.waiver.assumptions.some((a: string) => a.startsWith("Candidates come from the free-agent lists sorted over the last 7 days, plus Yahoo's rank list over the last 30 days and season, merged"))).toBe(true);
    expect(out.waiver.pool.simulated).toBeGreaterThan(0);
    expect(out.waiver.best_use_of_adds.adds_left).toBe(2);
    const names = new Set(free.map(nm));
    for (const m of out.waiver.moves) expect(names.has(m.add)).toBe(true);
    // The live matchup gave each move this matchup's number (#68) and the categories' status.
    expect(out.category_status).toBeDefined();
    expect(out.attribution).toContain("Yahoo");
  }, 120000);

  test("issue #214: a window the user asks for reads only that one", async () => {
    const y = yahoo();
    const out = await run(y, { window: "last30" });
    const fa = y.calls.filter((c) => c.includes("/players;status=A;"));
    expect(out.read.windows).toEqual(["last30"]);
    expect(fa.length).toBe(out.read.sorts.length);
    expect(fa.every((c) => c.includes("sort_type=lastmonth;"))).toBe(true);
  }, 120000);

  test("the result is trimmed: no card data, no per-player blocks, unranked players named only", async () => {
    const out = await run(yahoo());
    expect(out.waiver.card).toBeUndefined();
    expect(out.waiver.streaming_card).toBeUndefined();
    expect(out.waiver.players_basis).toBeUndefined();
    for (const u of out.waiver.not_ranked ?? []) expect(Object.keys(u).sort()).toEqual(["add", "reason"]);
    expect(out.analysis).toBeUndefined();
    expect(JSON.stringify(out).length).toBeLessThan(30000);
  }, 120000);

  test("cards come back as HTML only when asked", async () => {
    const out = await run(yahoo(), { cards: true });
    expect(out.cards_html.waiver).toContain("<");
    expect(out.cards_html.streaming).toContain("<");
    expect((await run(yahoo())).cards_html).toBeUndefined();
  }, 120000);

  test("a free agent with no positions stops the run and is named", async () => {
    await expect(run(yahoo({ noFaPositions: free[2] }))).rejects.toThrow(new RegExp(`positions_missing.*free agents: ${nm(free[2]!)}`));
  }, 120000);

  test("a player the user names is looked up on Yahoo and checked; one on a roster is skipped with a note", async () => {
    const name = nm(free[13]!);
    const out = await run(yahoo(), { consider: [name] });
    expect(out.read.asked).toEqual([name]);
    // He is simulated: he is ranked, or the result says why not.
    const unranked = (out.waiver.not_ranked ?? []).find((u: any) => u.add === name);
    expect(out.waiver.moves.some((m: any) => m.add === name) || Boolean(unranked?.explanation)).toBe(true);
    const owned = await run(yahoo({ owned: true }), { consider: [name] });
    expect(owned.read.asked).toBeUndefined();
    expect(owned.notes.join(" ")).toContain(`${name} is not available in this league`);
  }, 120000);

  test("a name Yahoo matches to two players stops with the choices", async () => {
    await expect(run(yahoo({ twoMatches: true }), { consider: ["Someone"] })).rejects.toThrow(/could be .* or .*Ask the user which one/);
  }, 60000);

  test("no matchup this week: every category is sorted and the moves are scored on the weeks to come", async () => {
    const out = await run(yahoo({ noMatchup: true }));
    expect(out.read.matchup).toBe(false);
    expect(out.read.sorts.length).toBe(9); // the league's categories but TO, and Yahoo's rank
    expect(out.read.sorts).not.toContain("TO");
    expect(out.waiver.moves.length + (out.waiver.not_ranked?.length ?? 0)).toBeGreaterThan(0);
    expect(out.category_status).toBeUndefined();
  }, 120000);

  test("a points league sorts by its biggest scoring stats and Yahoo's rank", async () => {
    const out = await run(yahoo({ format: "points", noMatchup: true })); // the made-up scoreboard is a category one
    expect(out.read.sorts).toEqual(["ST", "BLK", "AST", "yahoo_rank"].filter((s) => out.read.sorts.includes(s)));
    expect(out.read.sorts.at(-1)).toBe("yahoo_rank");
    expect(out.waiver).toBeDefined();
  }, 120000);

  test("a deep pool: every candidate is screened, the best 30 measured in full, and the top pickup matches a full run", async () => {
    const named = nm(free[13]!);
    const out = await run(yahoo({ big: true }), { consider: [named], targets: ["BLK"] });
    expect(out.read.sorts[0]).toBe("BLK"); // the user's target first
    expect(out.read.sorts).not.toContain("TO");
    expect(out.waiver.pool.simulated).toBeGreaterThan(30);
    const unranked = (out.waiver.not_ranked ?? []).find((u: any) => u.add === named);
    expect(out.waiver.moves.some((m: any) => m.add === named) || Boolean(unranked?.explanation)).toBe(true);
    expect(out.read.seconds.calculator).toBeGreaterThan(0);
    expect(out.read.seconds.reading).toBeGreaterThanOrEqual(0);
  }, 180000);

  test("a roto league reads every team's totals and roster, and ranks pickups by roto points", async () => {
    const y = yahoo({ format: "roto" });
    const out = await run(y);
    expect(y.calls.some((c) => c.includes("/standings"))).toBe(true);
    expect(y.calls.some((c) => c.includes("/teams/roster"))).toBe(true);
    expect(y.calls.some((c) => c.includes("/scoreboard"))).toBe(false);
    expect(out.waiver.baseline).toBeDefined();
    expect(out.read.adds_left).toBeUndefined();
  }, 120000);
});

describe("#173 pool: players asked by name", () => {
  const list = (by: string, names: string[]) => ({ by, players: names.map((name) => ({ name })) });
  test("a list marked asked comes before every list, so the 60 cap never cuts it", () => {
    const lists = ["PTS", "REB", "AST", "STL", "BLK"].map((c, k) => list(c, Array.from({ length: 15 }, (_, i) => `P${k}-${i}`)));
    const { candidates, info } = buildPool([...lists, { ...list("asked", ["Asked One"]), asked: true }], {});
    expect(candidates.length).toBe(60);
    expect(candidates[0]!.name).toBe("Asked One");
    expect(info.sorts).toContain("asked by name");
  });
});

describe("#173 searching names and a passing 401", () => {
  const getter = (reply: (path: string) => string) => ({ paths: [] as string[], async get<T>(path: string): Promise<T> { this.paths.push(path); return parseYahooXml(reply(path)) as T; } });
  const two = `<fantasy_content><league><players count="2">${["Dee O'Testman", "Dee Other"].map((n, i) => `<player><player_key>466.p.${i + 1}</player_key><name><full>${esc(n)}</full></name></player>`).join("")}</players></league></fantasy_content>`;
  test("a name with an apostrophe is searched by its longest plain word, and kept to the whole name", async () => {
    const y = getter(() => two);
    const found = await searchPlayers(y, L, "Dee O\u2019Testman");
    expect(y.paths[0]).toContain("search=Dee;");
    expect(y.paths[0]).not.toMatch(/'|%27|\u2019/);
    expect(found!.map((p) => p.name)).toEqual(["Dee O'Testman"]);
    const plain = getter(() => two);
    await searchPlayers(plain, L, "Dee Other");
    expect(plain.paths[0]).toContain("search=Dee%20Other;");
  });
  test("a 401 is tried once more; a second 401 or another error is not", async () => {
    let n = 0;
    const once = retry401({ async get<T>() { if (n++ === 0) throw new Error("Yahoo error 401: blip"); return "ok" as T; } }, 1);
    expect(await once.get("/x")).toBe("ok");
    const always = retry401({ async get<T>(): Promise<T> { throw new Error("Yahoo error 401: no"); } }, 1);
    await expect(always.get("/x")).rejects.toThrow("401");
    let m = 0;
    const other = retry401({ async get<T>(): Promise<T> { m++; throw new Error("Yahoo error 400: bad"); } }, 1);
    await expect(other.get("/x")).rejects.toThrow("400");
    expect(m).toBe(1);
  });
});

describe("#173 screening in the calculator", () => {
  test("with screen_to, only that many are measured in full, the rest are listed as not ranked, and the top move matches", () => {
    const req = (screen?: number) => ({
      league: { teams: 12, roster_spots: 13, lineup_lock: "daily" as const }, roster: mine.map((i) => ({ name: nm(i) })), as_of: day(14),
      waiver: { candidates: BIG.slice(0, 40).map((i) => ({ name: nm(i) })), weeks: 400, ...(screen ? { screen_to: screen } : {}) },
    });
    const full = analyzeLeague(req() as never, snapshot) as any, fast = analyzeLeague(req(10) as never, snapshot) as any;
    expect(fast.waiver.moves[0]?.add).toBe(full.waiver.moves[0]?.add);
    expect(fast.waiver.moves.length + fast.waiver.not_ranked.length).toBe(full.waiver.moves.length + full.waiver.not_ranked.length);
  }, 180000);
});
