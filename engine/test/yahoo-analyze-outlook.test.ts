/**
 * Issue #175: yahoo_analyze_outlook reads the record, standings, remaining matchups with rosters, playoffs and the live score from
 * Yahoo, builds the calculator's request itself and runs it. Every Yahoo response is made up (Yahoo's shape, no real data); the
 * players are the test data file's.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { runTool, setMatchupDeps, type Getter } from "../src/yahoo/tools";
import type { ScheduleSource } from "../src/schedule";
import { day, free, mine, nm, other, snapshot as base, sweetener } from "./daily-moves.fixture";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "yahoo", name), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const POS = ["PG", "SG", "SF", "PF", "C"];
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"];
const playerXml = (i: number, n: number, opts: { dropPositions?: boolean; slot?: boolean; status?: string } = {}) => {
  const slot = n < 10 ? SLOTS[n]! : "BN";
  return `<player><player_key>466.p.${i + 1000}</player_key><player_id>${i + 1000}</player_id><name><full>${esc(nm(i))}</full></name>` +
    `<editorial_team_abbr>X</editorial_team_abbr>${opts.status ? `<status>${opts.status}</status>` : ""}${opts.dropPositions ? "" : `<eligible_positions><position>${POS[n % POS.length]}</position><position>Util</position></eligible_positions>`}` +
    (opts.slot === false ? "" : `<selected_position><position>${slot === "UTIL" ? "Util" : slot}</position></selected_position>`) + `</player>`;
};
const teamXml = (key: string, name: string, idx: number[], opts: { dropPositions?: boolean; outFirst?: boolean } = {}) =>
  `<team><team_key>${key}</team_key><name>${name}</name><roster><players count="${idx.length}">${idx.map((i, n) => playerXml(i, n, { dropPositions: opts.dropPositions, ...(opts.outFirst && n === 0 ? { status: "O" } : {}) })).join("")}</players></roster></team>`;

const TEAMS: [string, string][] = Array.from({ length: 12 }, (_, i) => [`466.l.1001.t.${i + 1}`, `Test Team ${String.fromCharCode(65 + ((i + 10) % 12))}`]);
// Team 3 is "Test Team A" (the user), team 4 "Test Team B", team 7 "Test Team G": as in team-matchups.xml.
TEAMS[2] = ["466.l.1001.t.3", "Test Team A"]; TEAMS[3] = ["466.l.1001.t.4", "Test Team B"]; TEAMS[6] = ["466.l.1001.t.7", "Test Team G"];
/** Six weeks done, each a nine-category week: category records. */
const records = [[30, 22, 2], [28, 24, 2], [33, 19, 2], [25, 27, 2], [27, 25, 2], [26, 26, 2], [29, 23, 2], [24, 28, 2], [27, 26, 1], [26, 27, 1], [23, 30, 1], [22, 31, 1]];
function standingsXml(empty = false): string {
  const teams = TEAMS.map(([k, n], i) => {
    const [w, l, t] = empty ? [0, 0, 0] : records[i]!;
    return `<team><team_key>${k}</team_key><name>${n}</name><team_standings>${empty ? "" : `<rank>${i + 1}</rank>`}<outcome_totals><wins>${w}</wins><losses>${l}</losses><ties>${t}</ties></outcome_totals></team_standings></team>`;
  }).join("");
  return `<fantasy_content><league><league_key>466.l.1001</league_key><standings><teams count="12">${teams}</teams></standings></league></fantasy_content>`;
}

const TODAY = "2026-12-08";
function yahoo(opts: { dropOpponentPositions?: boolean; empty?: boolean; outFirst?: boolean; noPlayoffs?: boolean } = {}): Getter & { calls: string[] } {
  const calls: string[] = [];
  const fixed: [RegExp, string][] = [
    [/\/game\/466\/game_weeks/, "game-weeks-full.xml"], [/\/team\/466\.l\.1001\.t\.3\/matchups/, "team-matchups.xml"],
    [/\/league\/466\.l\.1001\/scoreboard/, "scoreboard-complete.xml"], [/\/stats;type=date/, "day-stats-none.xml"],
  ];
  return {
    calls,
    async get<T>(path: string): Promise<T> {
      calls.push(path);
      if (/\/league\/466\.l\.1001\/settings/.test(path)) {
        const xml = fixture("settings-full.xml");
        return parseYahooXml(opts.noPlayoffs ? xml.replace("<uses_playoff>1</uses_playoff>", "<uses_playoff>0</uses_playoff>") : xml) as T;
      }
      if (/\/league\/466\.l\.1001\/standings/.test(path)) return parseYahooXml(standingsXml(opts.empty)) as T;
      if (/\/league\/466\.l\.1001\/teams\/roster/.test(path)) {
        const roster = (k: string, n: string) => opts.empty ? teamXml(k, n, []) :
          k.endsWith(".t.3") ? teamXml(k, n, mine, { outFirst: opts.outFirst }) : k.endsWith(".t.7") ? teamXml(k, n, other, { dropPositions: opts.dropOpponentPositions }) :
          k.endsWith(".t.4") ? teamXml(k, n, free.slice(0, 13)) : teamXml(k, n, []);
        return parseYahooXml(`<fantasy_content><league><league_key>466.l.1001</league_key><teams count="12">${TEAMS.map(([k, n]) => roster(k, n)).join("")}</teams></league></fantasy_content>`) as T;
      }
      if (/\/players;search=/.test(path)) return parseYahooXml(`<fantasy_content><league><league_key>466.l.1001</league_key><players count="1">${playerXml(sweetener, 2, { slot: false })}</players></league></fantasy_content>`) as T;
      if (/\/team\/466\.l\.1001\.t\.7\/roster/.test(path)) return parseYahooXml(`<fantasy_content>${teamXml("466.l.1001.t.7", "Test Team G", other)}</fantasy_content>`) as T;
      const hit = fixed.find(([re]) => re.test(path));
      if (!hit) throw new Error(`no fixture for ${path}`);
      return parseYahooXml(fixture(hit[1])) as T;
    },
  };
}

const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) days[day(i)] = [0, 2, 4].includes(i % 7) ? ["E1", "E2", "E3"] : ["L1", "L2", "L3"];
const snapshot = { ...base, schedule: { source: "test", days } };
const schedule: ScheduleSource & { asked: string[] } = {
  asked: [],
  async days(from, to) { this.asked.push(`days ${from} ${to}`); return Object.fromEntries(Object.entries(days).filter(([d]) => d >= from && d <= to)); },
  async gamesLeft(from, to, today) {
    this.asked.push(`left ${from} ${to}`);
    const games: Record<string, number> = {};
    for (const [d, ts] of Object.entries(days)) if (d >= from && d <= to) for (const t of ts) games[t] = (games[t] ?? 0) + 1;
    return { games, today: { date: today, state: "not_started" } };
  },
};

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "fa-yahoo-ao-"));
  process.env.FANTASY_ANALYST_HOME = home;
  setSystemTime(new Date(`${TODAY}T17:00:00Z`));
  setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
});
afterAll(() => { setSystemTime(); setMatchupDeps(undefined); rmSync(home, { recursive: true, force: true }); });

const run = (y: Getter, extra: Record<string, unknown> = {}) => runTool("yahoo_analyze_outlook", { team_key: "466.l.1001.t.3", weeks: 100, runs: 400, ...extra }, y) as Promise<Record<string, any>>;

describe("#175 yahoo_analyze_outlook", () => {
  test("reads the league, builds the request and runs it: live score for the week under way, opponents' rosters, standings", async () => {
    schedule.asked.length = 0;
    const y = yahoo();
    const out = await run(y, { cards: true });
    expect(out).toMatchObject({ found: true, analyzed: true, team_name: "Test Team A", record: { wins: 33, losses: 19, ties: 2 } });
    expect(out.read).toMatchObject({ today: TODAY, weeks_left: 2, first_week: "2026-11-30", live_score: "so_far", opponents_read: 2 });
    const o = out.outlook;
    expect(o.per_week.map((w: any) => [w.week_start, w.opponent])).toEqual([["2026-11-30", "roster"], ["2026-12-14", "roster"]]);
    expect(o.per_week[0].current).toBe("live");
    expect(o.playoffs.make_pct).toBeGreaterThanOrEqual(0);
    expect(o.expected_final_record).toBeDefined();
    // Trimmed: no card data, no team check riding along; the card comes back as HTML.
    expect(o.card).toBeUndefined();
    expect(out.players).toBeUndefined();
    expect(out.cards_html.outlook).toContain("Test Team A");
    // Games left for the week under way from today to its end; the rest of the season from the data file, past its end from the NBA.
    expect(schedule.asked).toContain("left 2026-12-08 2026-12-13");
    expect(schedule.asked.some((s) => s.startsWith(`days ${day(28)}`))).toBe(true);
    // No Claude-typed data: the request came from these reads only.
    expect(y.calls.some((c) => c.includes("/teams/roster"))).toBe(true);
  }, 120000);

  test("a move by names: the added player is read from Yahoo, the dropped one must be on the roster", async () => {
    const y = yahoo();
    const out = await run(y, { move: { add: nm(sweetener), drop: nm(mine[12]!) } });
    expect(y.calls.some((c) => c.includes("players;search="))).toBe(true);
    expect(out.read.move.add).toMatchObject({ name: nm(sweetener), positions: ["SF"] });
    expect(out.outlook.move).toHaveProperty("delta_wins");
    await expect(run(yahoo(), { move: { add: nm(sweetener), drop: nm(other[0]!) } })).rejects.toThrow(/is not on your roster/);
  }, 120000);

  test("a name with an apostrophe is searched without it (Yahoo answers 400 to one)", async () => {
    const y = yahoo();
    await run(y, { move: { add: "De'Test Player", drop: nm(mine[12]!) } }).catch(() => undefined);
    const q = y.calls.find((c) => c.includes("players;search="))!;
    expect(q).not.toContain("'");
    expect(q).not.toContain("%27");
    expect(q).toContain("search=Player");
  }, 120000);

  test("a trade target on another roster is taken from that roster, with its positions", async () => {
    const y = yahoo();
    const out = await run(y, { move: { give: [nm(mine[0]!)], get: [nm(free[0]!)] } });
    expect(y.calls.some((c) => c.includes("players;search="))).toBe(false);
    expect(out.read.move.get[0]).toMatchObject({ name: nm(free[0]!), positions: ["PG"] });
  }, 120000);

  test("return dates pass through; an OUT player with no date is played both ways", async () => {
    const both = await run(yahoo({ outFirst: true }));
    expect(both.outlook.out_no_date?.players).toEqual([nm(mine[0]!)]);
    const dated = await run(yahoo({ outFirst: true }), { return_dates: [{ name: nm(mine[0]!), return_date: "2026-12-15" }] });
    expect(dated.outlook.out_no_date).toBeUndefined();
    await expect(run(yahoo(), { return_dates: [{ name: nm(other[0]!), return_date: "2026-12-15" }] })).rejects.toThrow(/not on your roster/);
  }, 120000);

  test("an opponent with no positions stops the run and is named", async () => {
    await expect(run(yahoo({ dropOpponentPositions: true }))).rejects.toThrow(/positions_missing/);
  }, 120000);

  test("plain notes, no run: a league not started, no playoffs", async () => {
    const ns = await run(yahoo({ empty: true }));
    expect(ns).toMatchObject({ found: true, analyzed: false });
    expect(ns.note).toContain("may not have drafted");
    const np = await run(yahoo({ noPlayoffs: true }));
    expect(np).toMatchObject({ analyzed: false });
    expect(np.note).toContain("no playoffs");
  });

  test("after the week's games are final, no live-score week is read before it starts", async () => {
    setSystemTime(new Date("2026-12-14T17:00:00Z"));
    setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: "2026-12-14" });
    try {
      const y = yahoo();
      const out = await run(y);
      // Week 7 (midevent in the fixture) is still listed, but it ended Dec 13: the outlook leaves the over period out of the live score.
      expect(out.read.live_score).toBe("none");
    } finally {
      setSystemTime(new Date(`${TODAY}T17:00:00Z`));
      setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
    }
  }, 120000);
});
