/**
 * Issue #172: yahoo_team_check reads the league and every roster from Yahoo, builds the calculator's request itself and runs it.
 * Every Yahoo response is made up (Yahoo's shape, no real data); the players are the test data file's.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { runTool, setRunDeps, type Getter } from "../src/yahoo/tools";
import type { ScheduleSource } from "../src/schedule";
import { day, free, mine, nm, other, snapshot as base } from "./daily-moves.fixture";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "yahoo", name), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const POS = ["PG", "SG", "SF", "PF", "C"];
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "Util", "Util"];

/** One team in Yahoo's shape: 10 starters in the league's slots, the rest on the bench; `il` puts the last player on IL. */
function teamXml(key: string, name: string, idx: number[], o: { dropPositions?: number[]; il?: "INJ" | "OK" } = {}): string {
  const players = idx.map((i, n) => {
    const last = n === idx.length - 1, slot = o.il && last ? "IL" : n < 10 ? SLOTS[n]! : "BN";
    const pos = o.dropPositions?.includes(n) ? "" : `<eligible_positions><position>${POS[n % 5]}</position><position>Util</position></eligible_positions>`;
    return `<player><player_key>466.p.${i + 1000}</player_key><name><full>${esc(nm(i))}</full></name>${o.il && last && o.il !== "OK" ? `<status>${o.il}</status>` : ""}` +
      `${pos}<selected_position><position>${slot}</position></selected_position></player>`;
  }).join("");
  return `<team><team_key>${key}</team_key><name>${name}</name><roster><players count="${idx.length}">${players}</players></roster></team>`;
}
const third = free.slice(0, 13), fourth = [...free.slice(13), ...other.slice(10)];

function yahoo(o: { league?: string; drop?: { team: "me" | "other"; at: number[] }; il?: "INJ" | "OK"; empty?: boolean } = {}): Getter & { calls: string[] } {
  const league = o.league ?? "466.l.1001", roto = league === "466.l.1004", calls: string[] = [];
  const teams = () => [
    teamXml(`${league}.t.3`, "Test Team A", o.empty ? [] : mine, { ...(o.drop?.team === "me" ? { dropPositions: o.drop.at } : {}), ...(o.il ? { il: o.il } : {}) }),
    teamXml(`${league}.t.7`, "Test Team G", other, o.drop?.team === "other" ? { dropPositions: o.drop.at } : {}),
    teamXml(`${league}.t.9`, "Test Team I", third),
    ...(roto ? [teamXml(`${league}.t.10`, "Test Team J", fourth)] : []),
  ].join("");
  const stat = (id: number, v: string) => `<stat><stat_id>${id}</stat_id><value>${v}</value></stat>`;
  const standing = (k: string, n: string, pts: number) => `<team><team_key>${k}</team_key><name>${n}</name><team_stats><stats>${stat(9004003, `${pts}/${pts * 2}`)}${stat(5, ".500")}${stat(9007006, `${pts / 2}/${pts * 0.6}`)}${stat(8, ".833")}${stat(10, String(pts / 3))}${stat(12, String(pts * 3))}${stat(15, String(pts * 1.2))}${stat(16, String(pts * 0.7))}${stat(17, String(pts / 10))}${stat(18, String(pts / 12))}${stat(19, String(pts / 4))}</stats></team_stats></team>`;
  return {
    calls,
    async get<T>(path: string): Promise<T> {
      calls.push(path);
      if (/\/teams\/roster/.test(path)) return parseYahooXml(`<fantasy_content><league><league_key>${league}</league_key><teams count="${roto ? 4 : 3}">${teams()}</teams></league></fantasy_content>`) as T;
      if (/\/standings/.test(path)) return parseYahooXml(`<fantasy_content><league><league_key>${league}</league_key><scoring_type>roto</scoring_type><standings><teams count="3">${standing(`${league}.t.3`, "Test Team A", 900)}${standing(`${league}.t.7`, "Test Team G", 1000)}${standing(`${league}.t.9`, "Test Team I", 800)}${standing(`${league}.t.10`, "Test Team J", 700)}</teams></standings></league></fantasy_content>`) as T;
      // Roto: the same settings, scored as roto in a 4-team league.
      if (/\/settings/.test(path)) return parseYahooXml(roto ? fixture("settings-full.xml").replace(/<scoring_type>head<\/scoring_type>/, "<scoring_type>roto</scoring_type>").replace(/<num_teams>12</, "<num_teams>4<") : fixture("settings-full.xml")) as T;
      if (/\/game\/466\/game_weeks/.test(path)) return parseYahooXml(fixture("game-weeks-full.xml")) as T;
      if (/\/matchups/.test(path)) return parseYahooXml(fixture("team-matchups.xml")) as T;
      throw new Error(`no fixture for ${path}`);
    },
  };
}

const TODAY = "2026-12-08";
const days: Record<string, string[]> = {};
for (let i = 0; i < 120; i++) days[day(i)] = [0, 2, 4].includes(i % 7) ? ["E1", "E2", "E3"] : ["L1", "L2", "L3"];
const snapshot = { ...base, schedule: { source: "test", days } };
const schedule: ScheduleSource = { async days() { return {}; }, async gamesLeft() { return { games: {} }; } };

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "fa-yahoo-tc-"));
  process.env.FANTASY_ANALYST_HOME = home;
  setSystemTime(new Date(`${TODAY}T17:00:00Z`));
  setRunDeps({ schedule, snapshot: async () => ({ snapshot, bundled: false }), today: TODAY });
});
afterAll(() => { setSystemTime(); setRunDeps(undefined); rmSync(home, { recursive: true, force: true }); });

const run = (y: Getter, extra: Record<string, unknown> = {}, team = "466.l.1001.t.3") =>
  runTool("yahoo_team_check", { team_key: team, ...extra }, y) as Promise<Record<string, any>>;

describe("#172 yahoo_team_check", () => {
  test("league_rank false: the simulated-draft percentiles and this week's period against typical teams, labelled (#210 fallback)", async () => {
    const a = (await run(yahoo(), { league_rank: false })).analysis;
    expect(a.ranking.length).toBe(9);
    expect(a.percentile_basis.say).toContain("simulated");
    expect(a.matchup.week_win_pct).toBeNumber();
    // This week's period (Nov 30 - Dec 13 holds Dec 8), not the data file's week; and no copies of what is already elsewhere.
    expect(a.matchup.matchup_period).toMatchObject({ start: "2026-11-30", end: "2026-12-13" });
    expect(a.matchup.period_over).toBeUndefined();
    for (const k of ["names", "players_basis", "each_category_prob", "card"]) expect(a.matchup[k]).toBeUndefined();
    expect(a.league_rank?.source ?? "none").not.toBe("leaguemates");
  }, 60000);
  test("one call: reads the league and every roster, runs the calculator, returns a trimmed result", async () => {
    const y = yahoo();
    const out = await run(y);
    expect(out.analyzed).toBe(true);
    const a = out.analysis;
    // Issue #210: leaguemates read, so only the comparison with them: no simulated-draft percentiles, no typical week.
    for (const k of ["ranking", "percentile_basis", "matchup"]) expect(a[k]).toBeUndefined();
    expect(a.assumptions.some((x: string) => x.startsWith("Benchmark: "))).toBe(false);
    expect(a.league_rank.source).toBe("leaguemates");
    expect(a.league_rank.categories.every((c: { rank?: number }) => typeof c.rank === "number")).toBe(true);
    expect(a.league_rank.table.length).toBe(3);
    expect(out.read).toMatchObject({ today: TODAY, team: "Test Team A", players: 13, leaguemates: 2 });
    // Trimmed: no card data, no raw totals, no matched names; players keep their values for "who drives a category".
    for (const k of ["team_card", "categories", "pool"]) expect(a[k]).toBeUndefined();
    expect(a.names).toBeUndefined();
    expect(Object.keys(a.players[0]).sort()).toEqual(expect.arrayContaining(["name", "status", "confidence", "z"]));
    expect(a.players[0].basis).toBeUndefined();
    expect(out.cards_html).toBeUndefined();
    expect(out.attribution).toContain("Yahoo");
    // Settings (3 calls) and one read of every roster: nothing per team.
    expect(y.calls.filter((c) => c.includes("/roster")).length).toBe(1);
  }, 60000);

  test("cards: the team-check card comes back as HTML, nothing else", async () => {
    const out = await run(yahoo(), { cards: true });
    expect(Object.keys(out.cards_html)).toEqual(["team_check"]);
    expect(out.cards_html.team_check).toContain("Test Team A");
  }, 60000);

  test("a player Yahoo sends with no positions stops the run and is named, on any team", async () => {
    await expect(run(yahoo({ drop: { team: "me", at: [2] } }))).rejects.toThrow(new RegExp(`positions_missing: .*your roster: ${nm(mine[2]!)}`));
    await expect(run(yahoo({ drop: { team: "other", at: [0] } }))).rejects.toThrow(new RegExp(`Test Team G: ${nm(other[0]!)}`));
  });

  test("without the league rank, only your roster and the settings are used", async () => {
    const out = await run(yahoo({ drop: { team: "other", at: [0] } }), { league_rank: false });
    expect(out.analysis.league_rank?.source).not.toBe("leaguemates");
    expect(out.read.leaguemates).toBe(0);
  }, 60000);

  test("a stated punt and a return date pass through", async () => {
    const il = nm(mine[mine.length - 1]!);
    const out = await run(yahoo({ il: "INJ" }), { punt: ["FT%"], return_dates: [{ name: il, return_date: "2026-12-20" }] });
    expect(out.analysis.punt_view.kept.length).toBe(8);
    expect(out.analysis.league_rank.il_note).toContain(il);
    await expect(run(yahoo(), { return_dates: [{ name: "Nobody Here", return_date: "2026-12-20" }] })).rejects.toThrow(/not on your roster/);
    await expect(run(yahoo(), { return_dates: [{ name: il, return_date: "soon" }] })).rejects.toThrow(/not a date/);
  }, 60000);

  test("a healthy player parked in an IL slot is named in notes (#147)", async () => {
    const out = await run(yahoo({ il: "OK" }));
    expect(out.notes.join(" ")).toContain("sits in an IL slot but Yahoo lists him healthy");
  }, 60000);

  test("an empty roster says so and runs nothing", async () => {
    const out = await run(yahoo({ empty: true }));
    expect(out.analyzed).toBe(false);
    expect(out.note).toContain("No players on your roster");
  });

  test("roto: the standings' totals and every roster go in; the standings card comes back too", async () => {
    const out = await run(yahoo({ league: "466.l.1004" }), { cards: true }, "466.l.1004.t.3");
    expect(out.analyzed).toBe(true);
    expect(out.analysis.roto).toBe(true);
    expect(out.analysis.team_check.table.length).toBe(4);
    expect(Object.keys(out.cards_html).sort()).toEqual(["standings", "team_check"]);
  }, 60000);
});
