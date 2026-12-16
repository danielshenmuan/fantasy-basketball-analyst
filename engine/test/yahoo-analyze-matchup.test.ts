/**
 * Issue #168: yahoo_analyze_matchup reads both teams from Yahoo, builds the calculator's request itself and runs it.
 * Every Yahoo response is made up (Yahoo's shape, no real data); the players are the test data file's.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { gamesPlayed, perGame } from "../src/yahoo/map";
import { runTool, setMatchupDeps, type Getter } from "../src/yahoo/tools";
import type { ScheduleSource } from "../src/schedule";
import { day, mine, nm, other, snapshot as base } from "./daily-moves.fixture";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "yahoo", name), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const POS = ["PG", "SG", "SF", "PF", "C"];
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"];
/** One team's roster in Yahoo's shape: 10 starters in the league's slots, 3 on the bench. `dropPositions` leaves the eligible positions out. */
function rosterXml(teamKey: string, teamName: string, idx: number[], opts: { dropPositions?: boolean; swap?: boolean; stats?: boolean } = {}): string {
  const players = idx.map((i, n) => {
    // `swap`: the last starter and the first bench player trade places.
    const at = opts.swap && (n === 9 || n === 10) ? 19 - n : n, slot = at < 10 ? SLOTS[at]! : "BN";
    const pos = POS[n % POS.length]!;
    return `<player><player_key>466.p.${i + 1000}</player_key><player_id>${i + 1000}</player_id><name><full>${esc(nm(i))}</full></name>` +
      `<editorial_team_abbr>X</editorial_team_abbr>${opts.dropPositions ? "" : `<eligible_positions><position>${pos}</position><position>Util</position></eligible_positions>`}` +
      `<selected_position><position>${slot === "UTIL" ? "Util" : slot}</position></selected_position>${opts.stats ? `<player_stats><stats><stat><stat_id>9004003</stat_id><value>${n === 1 ? "0/0" : "3/7"}</value></stat><stat><stat_id>17</stat_id><value>0</value></stat></stats></player_stats>` : ""}</player>`;
  }).join("");
  return `<fantasy_content><team><team_key>${teamKey}</team_key><name>${teamName}</name><roster><players count="${idx.length}">${players}</players></roster></team></fantasy_content>`;
}

const TODAY = "2026-12-08";
/** `idle`: that side never touches a lineup after today, so every later day is a copy. Otherwise two players swap every day. */
function yahoo(opts: { dropOpponentPositions?: boolean; idle?: ("you" | "opponent")[]; empty?: boolean; playingToday?: boolean } = {}): Getter & { calls: string[] } {
  const calls: string[] = [];
  const fixed: [RegExp, string][] = [
    [/\/league\/466\.l\.1001\/settings/, "settings-full.xml"], [/\/game\/466\/game_weeks/, "game-weeks-full.xml"],
    [/\/team\/466\.l\.1001\.t\.3\/matchups/, "team-matchups.xml"], [/\/league\/466\.l\.1001\/scoreboard/, "scoreboard-complete.xml"],
    [/\/stats;type=date/, opts.playingToday ? "day-stats.xml" : "day-stats-none.xml"], [/\/players;status=FA;/, "free-agents.xml"],
  ];
  return {
    calls,
    async get<T>(path: string): Promise<T> {
      calls.push(path);
      const date = /;date=(\d{4}-\d{2}-\d{2})/.exec(path)?.[1] ?? TODAY;
      const swap = (side: "you" | "opponent") => !opts.idle?.includes(side) && Number(date.slice(8)) % 2 === 1;
      const you = () => rosterXml("466.l.1001.t.3", "Test Team A", opts.empty ? [] : mine, { swap: swap("you"), stats: path.includes("/players/stats") });
      const them = () => rosterXml("466.l.1001.t.7", "Test Team G", opts.empty ? [] : other, { dropPositions: opts.dropOpponentPositions, swap: swap("opponent"), stats: path.includes("/players/stats") });
      if (path.startsWith("/teams;team_keys=")) return parseYahooXml(`<fantasy_content><teams count="2">${(you() + them()).replace(/<\/?fantasy_content>/g, "")}</teams></fantasy_content>`) as T;
      if (/\/team\/466\.l\.1001\.t\.3\/roster/.test(path)) return parseYahooXml(you()) as T;
      if (/\/team\/466\.l\.1001\.t\.7\/roster/.test(path)) return parseYahooXml(them()) as T;
      const hit = fixed.find(([re]) => re.test(path));
      if (!hit) throw new Error(`no fixture for ${path}`);
      return parseYahooXml(fixture(hit[1])) as T;
    },
  };
}

// The period is Nov 30 - Dec 13; both lineups play on staggered teams, so the test schedule covers the whole period.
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
  home = mkdtempSync(join(tmpdir(), "fa-yahoo-am-"));
  process.env.FANTASY_ANALYST_HOME = home;
  setSystemTime(new Date(`${TODAY}T17:00:00Z`));
  setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
});
afterAll(() => { setSystemTime(); setMatchupDeps(undefined); rmSync(home, { recursive: true, force: true }); });

const run = (y: Getter, extra: Record<string, unknown> = {}) => runTool("yahoo_analyze_matchup", { team_key: "466.l.1001.t.3", weeks: 200, ...extra }, y) as Promise<Record<string, any>>;

describe("#168 yahoo_analyze_matchup", () => {
  test("reads both teams and runs the calculator; positions reach it, and the real lineups are used", async () => {
    const y = yahoo();
    const out = await run(y);
    expect(out.found).toBe(true);
    const m = out.analysis.matchup;
    expect(m.opponent).toBe("roster");
    expect(m.so_far_counted).toBe(true);
    // Both teams' lineups were read for every day from today to the period's end (Dec 8 - Dec 13 = 6 days), one read a day, today's from the first.
    expect(out.read).toMatchObject({ today: TODAY, week: 7, counted_from: TODAY, set_lineup_days: { you: 6, opponent: 6 } });
    expect(y.calls.filter((c) => c.startsWith("/teams;") && /\/roster;date=2026-12-(09|1[0-3])$/.test(c)).length).toBe(5);
    expect(schedule.asked.some((s) => s.startsWith("left 2026-12-08 2026-12-13"))).toBe(true);
  }, 60000);

  test("a coming day that only copies the day before is not a set lineup: the best lineup is used, and the days are named", async () => {
    const out = await run(yahoo({ idle: ["opponent"] }));
    const later = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
    expect(out.read.set_lineup_days).toEqual({ you: 6, opponent: 1 });
    expect(out.read.days_not_set).toEqual({ you: [], opponent: later });
    expect(out.notes.join(" ")).toContain(`the best lineup is used: the opponent ${later.join(", ")}.`);
    expect((await run(yahoo())).notes.join(" ")).not.toContain("Not set on Yahoo yet");
  }, 60000);

  test("a player Yahoo sends with no positions stops the run and is named", async () => {
    await expect(run(yahoo({ dropOpponentPositions: true }))).rejects.toThrow(/positions_missing.*the opponent: /);
  });

  test("the user's own answers pass through: a scenario shows on the result", async () => {
    const out = await run(yahoo(), { scenarios: [{ name: nm(other[0]!), side: "opponent", out_until: "2026-12-10" }] });
    expect(JSON.stringify(out.analysis.matchup)).toContain("assumption");
  }, 60000);

  test("when every game today is final, the count starts tomorrow", async () => {
    const final: ScheduleSource = { days: schedule.days.bind(schedule), async gamesLeft(from, to, today) { const r = await schedule.gamesLeft(from, to, today); return { ...r, today: { date: today, state: "final" } }; } };
    setMatchupDeps({ schedule: final, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
    try {
      const out = await run(yahoo());
      expect(out.read).toMatchObject({ counted_from: "2026-12-09", today_state: "final", set_lineup_days: { you: 5, opponent: 5 } });
    } finally {
      setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
    }
  }, 60000);

  test("a period that is over returns the category result and the totals, and simulates nothing", async () => {
    setSystemTime(new Date("2026-12-15T17:00:00Z"));
    setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: "2026-12-15" });
    try {
      const out = await run(yahoo());
      expect(out).toMatchObject({ found: true, over: true });
      expect(out.analysis).toBeUndefined();
      expect(out.final).toMatchObject({ score: "5-4", result: "won" });
      expect(out.final.categories).toContainEqual({ name: "TO", you: 120, opponent: 110, result: "lost" });
      expect(out.so_far.you.pts).toBe(997);
    } finally {
      setSystemTime(new Date(`${TODAY}T17:00:00Z`));
      setMatchupDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
    }
  });
});

describe("#159 games played, live and left", () => {
  test("starters with a stat line count; a starter with an all-zero line, the bench and the injured list do not", () => {
    const of = (xml: string) => gamesPlayed(parseYahooXml(xml));
    const xml = rosterXml("466.l.1001.t.3", "Test Team A", mine, { stats: true });
    expect(of(xml)).toBe(9); // 10 starters, one sat out; 3 on the bench
    expect(of(xml.replace("<position>PG</position></selected_position>", "<position>IL</position></selected_position>"))).toBe(8);
  });
  test("per game: counting stats only", () => {
    expect(perGame({ stl: 70, fg_pct: 0.47, points: 5 }, 56)).toEqual({ stl: 1.25 });
  });
  test("the analysis and yahoo_matchup give the games played beside Yahoo's own count, and per-game numbers", async () => {
    const out = await run(yahoo());
    expect(out.games.you).toMatchObject({ yahoo_completed: 82, live: 1, remaining: 18, adds_used: 2, played: 81 }); // 9 a day, Nov 30 - Dec 8
    expect(out.games.you.per_game_played.stl).toBe(0.86); // 70 / 81
    expect(out.games.opponent).toMatchObject({ yahoo_completed: 90, live: 0, remaining: 20, played: 81 });
    const plain = (await runTool("yahoo_matchup", { team_key: "466.l.1001.t.3" }, yahoo())) as Record<string, any>;
    expect(plain.games.you).toEqual({ yahoo_completed: 82, live: 1, remaining: 18, adds_used: 2 });
  }, 60000);
});

describe("#168 streaming, return dates and leagues with nothing to analyse", () => {
  test("streaming reads the free agents itself, with the adds left worked out from Yahoo", async () => {
    const y = yahoo();
    const out = await run(y, { streaming: true });
    const sorts = y.calls.filter((c) => c.includes("/players;status=FA;"));
    expect(sorts.some((c) => c.includes("sort=AR"))).toBe(true);
    expect(sorts.length).toBeGreaterThan(1); // at least one category still open
    expect(out.analysis.matchup.daily.streaming ?? out.analysis.matchup.streaming).toBeDefined();
    expect(JSON.stringify(out.analysis.matchup)).toContain('"adds_left":2'); // 4 a week, 2 used
    const plain = yahoo();
    await run(plain);
    expect(plain.calls.some((c) => c.includes("/players;status="))).toBe(false);
  }, 60000);

  test("a return date the user gives is applied to the player by name, on either side", async () => {
    const games = (o: Record<string, any>) => o.analysis.matchup.daily.inputs.games_left.opponent as number;
    const all = await run(yahoo()), later = await run(yahoo(), { return_dates: [{ name: nm(other[0]!), return_date: "2026-12-13" }] });
    expect(games(later)).toBeLessThan(games(all));
    await expect(run(yahoo(), { return_dates: [{ name: "Nobody Atall", return_date: "2026-12-12" }] })).rejects.toThrow('"Nobody Atall" is not on either roster');
    await expect(run(yahoo(), { return_dates: [{ name: nm(other[0]!), return_date: "Friday" }] })).rejects.toThrow("is not a date");
  }, 60000);

  test("a league with empty rosters gives a plain reason, not an error", async () => {
    const out = await run(yahoo({ empty: true }));
    expect(out).toMatchObject({ found: true, analyzed: false });
    expect(out.note).toContain("may not have drafted yet");
  });
});

describe("#168 cards, notes and dates", () => {
  test("cards come back as HTML, with nothing written to disk, and only when asked", async () => {
    const before = readdirSync(tmpdir()).filter((f) => f.startsWith("fantasy-analyst-cards-")).length;
    const out = await run(yahoo(), { cards: true });
    expect(out.cards_html.matchup).toContain("<div");
    expect(out.cards_html.lineup).toContain("<");
    expect(out.card_files).toBeUndefined();
    expect(out.analysis.matchup.lineup_card).toBeUndefined();
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith("fantasy-analyst-cards-")).length).toBe(before);
    expect((await run(yahoo())).cards_html).toBeUndefined();
  }, 60000);

  test("games in progress: the score without today is used, and no note asks which score to use", async () => {
    const out = await run(yahoo({ playingToday: true }));
    expect(out.read.live_score).toBe("so_far_before_today");
    expect(out.analysis.matchup.daily.inputs.live_score.you.pts).toBe(961); // 997 less today's 36
    expect(out.notes.join(" ")).not.toContain("Unless every game today is final");
    expect(out.notes.join(" ")).toContain("they can still change it");
    const hand = (await runTool("yahoo_matchup", { team_key: "466.l.1001.t.3" }, yahoo({ playingToday: true }))) as Record<string, any>;
    expect(hand.notes.join(" ")).toContain("Unless every game today is final");
  }, 60000);

  test("the calculator counts from today, not from the data file's date", async () => {
    const out = await run(yahoo());
    expect(out.analysis.matchup.daily.inputs.as_of).toBe(TODAY); // the data file is from Nov 23
  }, 60000);
});

describe("#168 when the schedule or the day needs care", () => {
  const using = async (s: Partial<ScheduleSource>, f: () => Promise<void>) => {
    const deps = { snapshot: async () => ({ snapshot, bundled: false }), today: TODAY };
    setMatchupDeps({ ...deps, schedule: { days: schedule.days.bind(schedule), gamesLeft: schedule.gamesLeft.bind(schedule), ...s } });
    try { await f(); } finally { setMatchupDeps({ ...deps, schedule }); }
  };
  test("a live schedule that cannot be read falls back to the data file's, and says so", async () => {
    await using({ async gamesLeft() { throw new Error("down"); } }, async () => {
      const out = await run(yahoo());
      expect(out.analysis.matchup.daily.inputs.games_left).toEqual((await (async () => { setMatchupDeps({ snapshot: async () => ({ snapshot, bundled: false }), today: TODAY, schedule }); return run(yahoo()); })()).analysis.matchup.daily.inputs.games_left);
      expect(out.notes.join(" ")).toContain("data file's schedule was used");
    });
  }, 60000);
  test("sitting a player is one argument, not a request by hand", async () => {
    const base = await run(yahoo()), out = await run(yahoo(), { bench: [{ name: nm(mine[0]!), days: ["2026-12-09"] }] });
    expect(JSON.stringify(out.analysis.matchup.daily)).not.toBe(JSON.stringify(base.analysis.matchup.daily));
  }, 60000);
});
