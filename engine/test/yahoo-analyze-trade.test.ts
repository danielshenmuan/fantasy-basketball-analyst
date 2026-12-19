/**
 * Issue #174: yahoo_analyze_trade reads every roster, ranks and (roto) the standings from Yahoo, finds the other team, builds the
 * calculator's request itself and runs it. Every Yahoo response is made up (Yahoo's shape, no real data); the players are the
 * test data file's.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { runTool, setMatchupDeps, type Getter } from "../src/yahoo/tools";
import { free, mine, nm, other, snapshot as base } from "./daily-moves.fixture";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "yahoo", name), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const POS = ["PG", "SG", "SF", "PF", "C"];
const SLOTS = ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"];
const key = (i: number) => `466.p.${i + 1000}`;

/** One team in Yahoo's shape: 10 starters in the league's slots, the rest on the bench. */
function teamXml(teamKey: string, teamName: string, idx: number[], opts: { out?: number } = {}): string {
  const players = idx.map((i, n) => {
    const slot = n < 10 ? SLOTS[n]! : "BN";
    return `<player><player_key>${key(i)}</player_key><player_id>${i + 1000}</player_id><name><full>${esc(nm(i))}</full></name>` +
      (opts.out === i ? "<status>O</status>" : "") +
      `<editorial_team_abbr>X</editorial_team_abbr><eligible_positions><position>${POS[n % POS.length]}</position><position>Util</position></eligible_positions>` +
      `<selected_position><position>${slot === "UTIL" ? "Util" : slot}</position></selected_position></player>`;
  }).join("");
  return `<team><team_key>${teamKey}</team_key><name>${teamName}</name><roster><players count="${idx.length}">${players}</players></roster></team>`;
}

/** Yahoo's players-by-key answer: rank by place in the data file, % rostered falling with it. */
function ranksXml(path: string): string {
  const keys = /player_keys=([^;]+)/.exec(path)![1]!.split(",");
  const players = keys.map((k) => {
    const i = Number(k.split(".p.")[1]) - 1000;
    return `<player><player_key>${k}</player_key><name><full>${esc(nm(i))}</full></name><eligible_positions><position>PG</position></eligible_positions>` +
      `<player_ranks><player_rank><rank_type>S</rank_type><rank_season>2026</rank_season><rank_value>${i + 1}</rank_value></player_rank></player_ranks>` +
      `<percent_owned><value>${Math.max(1, 99 - i)}</value></percent_owned></player>`;
  }).join("");
  return `<fantasy_content><league><league_key>466.l.1001</league_key><players count="${keys.length}">${players}</players></league></fantasy_content>`;
}

/** Made-up roto standings for four teams: FGM/A, FG%, PTS and ST, as the roto fixture's settings score them. */
function rotoStandings(): string {
  const teams = [["466.l.1004.t.1", "Roto One"], ["466.l.1004.t.2", "Roto Two"], ["466.l.1004.t.9", "Third Team"], ["466.l.1004.t.10", "Roto Four"]].map(([k, n], i) =>
    `<team><team_key>${k}</team_key><name>${n}</name><team_stats><stats><stat><stat_id>9004003</stat_id><value>${1200 - i * 30}/${2500 - i * 20}</value></stat>` +
    `<stat><stat_id>5</stat_id><value>.470</value></stat><stat><stat_id>12</stat_id><value>${3200 - i * 90}</value></stat><stat><stat_id>17</stat_id><value>${210 + i * 7}</value></stat></stats></team_stats>` +
    `<team_standings><rank>${i + 1}</rank></team_standings></team>`).join("");
  return `<fantasy_content><league><league_key>466.l.1004</league_key><scoring_type>roto</scoring_type><standings><teams count="4">${teams}</teams></standings></league></fantasy_content>`;
}

const TODAY = "2026-12-08";
function yahoo(opts: { roto?: boolean; emptyMe?: boolean; outPlayer?: number } = {}): Getter & { calls: string[] } {
  const calls: string[] = [];
  const lk = opts.roto ? "466.l.1004" : "466.l.1001";
  const [me, them, third] = opts.roto ? ["466.l.1004.t.1", "466.l.1004.t.2", "466.l.1004.t.9"] : ["466.l.1001.t.3", "466.l.1001.t.7", "466.l.1001.t.5"];
  const [meName, themName] = opts.roto ? ["Roto One", "Roto Two"] : ["Test Team A", "Test Team G"];
  const fixed: [RegExp, string][] = opts.roto
    ? []
    : [[/\/league\/466\.l\.1001\/settings/, "settings-full.xml"]];
  fixed.push([/\/game\/466\/game_weeks/, "game-weeks-full.xml"], [/\/team\/[^/]+\/matchups/, "team-matchups.xml"]);
  return {
    calls,
    async get<T>(path: string): Promise<T> {
      calls.push(path);
      if (path.startsWith(`/league/${lk}/teams/roster`)) {
        const teams = teamXml(me, meName, opts.emptyMe ? [] : mine, { out: opts.outPlayer }) + teamXml(them, themName, other, { out: opts.outPlayer }) +
          (opts.roto ? teamXml(third, "Third Team", free.slice(0, 7)) + teamXml("466.l.1004.t.10", "Roto Four", free.slice(7, 14)) : teamXml(third, "Third Team", free.slice(0, 13)));
        return parseYahooXml(`<fantasy_content><league><league_key>${lk}</league_key><teams count="3">${teams}</teams></league></fantasy_content>`) as T;
      }
      if (path.includes("/players;player_keys=")) return parseYahooXml(ranksXml(path)) as T;
      if (opts.roto && path.includes("/league/466.l.1004/standings")) return parseYahooXml(rotoStandings()) as T;
      // The roto fixture's league, with a league size the calculator takes.
      if (opts.roto && path.includes("/league/466.l.1004/settings")) {
        const slots = /<roster_positions>[\s\S]*<\/roster_positions>/.exec(fixture("settings-full.xml"))![0];
        return parseYahooXml(fixture("settings-roto.xml").replace(/<num_teams>2</, "<num_teams>8<").replace("<settings>", `<settings>${slots}`)) as T;
      }
      const hit = fixed.find(([re]) => re.test(path));
      if (!hit) throw new Error(`no fixture for ${path}`);
      return parseYahooXml(fixture(hit[1])) as T;
    },
  };
}

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "fa-yahoo-at-"));
  process.env.FANTASY_ANALYST_HOME = home;
  setSystemTime(new Date(`${TODAY}T17:00:00Z`));
  setMatchupDeps({ snapshot: async () => ({ snapshot: base, bundled: false }), today: TODAY });
});
afterAll(() => { setSystemTime(); setMatchupDeps(undefined); rmSync(home, { recursive: true, force: true }); });

const run = (y: Getter, extra: Record<string, unknown> = {}) =>
  runTool("yahoo_analyze_trade", { team_key: "466.l.1001.t.3", weeks: 200, ...extra }, y) as Promise<Record<string, any>>;

describe("#174 yahoo_analyze_trade", () => {
  test("evaluates a trade from the names alone: finds the other team, reads positions and ranks, runs the calculator", async () => {
    const y = yahoo();
    const out = await run(y, { give: [nm(mine[9]!)], get: [nm(other[12]!)] });
    expect(out.found).toBe(true);
    expect(out.partner).toBe("Test Team G");
    const t = out.analysis.trade;
    expect(t.mode).toBe("evaluate");
    expect(typeof t.you.delta_points).toBe("number");
    expect(t.other_team).toBeDefined();
    expect(out.read.give).toEqual([nm(mine[9]!)]);
    expect(out.read.partner_players).toBe(other.length);
    // One read of every roster, then ranks for both sides (25 a call): no roster read per team.
    expect(y.calls.filter((c) => c.includes("/teams/roster")).length).toBe(1);
    expect(y.calls.filter((c) => c.includes("player_keys=")).length).toBe(2);
    expect(y.calls.some((c) => /\/team\/[^/]+\/roster/.test(c))).toBe(false);
    // Positions reached the calculator: no warning that the slot check is off.
    expect(t.assumptions.join(" ")).not.toContain("no positions were given");
    expect(out.attribution).toContain("Yahoo");
    // Issue #226: judged against the league's real teams (the schedule read for the periods gives the remaining matchups: no extra call).
    expect(["schedule", "league_average"]).toContain(t.opponents);
    expect(t.assumptions.join(" ")).not.toContain("typical opponents");
    expect(y.calls.filter((c) => /\/team\/[^/]+\/matchups/.test(c)).length).toBe(1);
  });

  test("the result is trimmed: no card data, no name list of matched players, value basis only for the players in the trade", async () => {
    const out = await run(yahoo(), { give: [nm(mine[9]!)], get: [nm(other[12]!)], cards: true });
    const t = out.analysis.trade;
    expect(t.card).toBeUndefined();
    expect(t.names).toBeUndefined();
    expect(Object.keys(t.players_basis ?? {}).sort()).toEqual([nm(mine[9]!), nm(other[12]!)].sort());
    expect(out.analysis.team_card).toBeUndefined();
    expect(out.cards_html.trade).toContain("<");
    expect(JSON.stringify(out).length).toBeLessThan(25_000);
  });

  test("a misspelled name comes back unscored as trade.unresolved, with the closest names", async () => {
    const typo = nm(other[12]!).replace(/[aeiou](?=[^aeiou]*$)/, "x");
    const out = await run(yahoo(), { give: [nm(mine[9]!)], get: [typo], partner: "Test Team G" });
    const t = out.analysis?.trade ?? out.trade;
    expect(t.unresolved?.[0]?.input).toBe(typo);
    expect(t.you).toBeUndefined();
  });

  test("a misspelled name with no partner named is also unresolved, not a guess", async () => {
    const out = await run(yahoo(), { give: [nm(mine[9]!)], get: ["Zzqx Nobodyy"] });
    expect(out.analyzed).toBe(false);
    expect(out.trade.unresolved[0].input).toBe("Zzqx Nobodyy");
  });

  test("players from two teams, a player already mine, or a free agent stop with a plain message", async () => {
    await expect(run(yahoo(), { give: [nm(mine[9]!)], get: [nm(other[12]!), nm(free[0]!)] })).rejects.toThrow("different teams");
    await expect(run(yahoo(), { give: [nm(mine[9]!)], get: [nm(mine[3]!)] })).rejects.toThrow("already on your roster");
    await expect(run(yahoo(), { give: [nm(mine[9]!)], get: [nm(free[13]!)] })).rejects.toThrow("not on any team");
  });

  test("a search needs the partner, found by name or team key; it keeps the search options", async () => {
    await expect(run(yahoo(), { search: true })).rejects.toThrow("needs the other team");
    await expect(run(yahoo(), { search: true, partner: "Nope" })).rejects.toThrow("Test Team G");
    const out = await run(yahoo(), { search: true, partner: "team g", give: [nm(mine[9]!)], top: 3 });
    expect(out.partner).toBe("Test Team G");
    const t = out.analysis.trade;
    expect(t.mode).toBe("search");
    for (const o of t.offers) expect(o.give).toContain(nm(mine[9]!));
    expect(t.offers.length).toBeLessThanOrEqual(3);
    const byKey = await run(yahoo(), { search: true, partner: "466.l.1001.t.7", top: 2 });
    expect(byKey.partner).toBe("Test Team G");
  });

  test("a return date the user gives reaches the player; a name on neither roster stops", async () => {
    const y = yahoo({ outPlayer: other[12]! });
    const noDate = await run(y, { give: [nm(mine[9]!)], get: [nm(other[12]!)] });
    expect(noDate.analysis.trade.out_no_date?.players).toEqual([nm(other[12]!)]);
    const dated = await run(yahoo({ outPlayer: other[12]! }), { give: [nm(mine[9]!)], get: [nm(other[12]!)], return_dates: [{ name: nm(other[12]!), return_date: "2026-12-20" }] });
    expect(dated.analysis.trade.out_no_date).toBeUndefined();
    await expect(run(yahoo(), { give: [nm(mine[9]!)], get: [nm(other[12]!)], return_dates: [{ name: nm(free[0]!), return_date: "2026-12-20" }] })).rejects.toThrow("not on your roster");
  });

  test("an empty roster says so instead of running", async () => {
    const out = await run(yahoo({ emptyMe: true }), { give: ["X"], get: [nm(other[12]!)] });
    expect(out.analyzed).toBe(false);
  });

  test("roto: reads the standings, names the partner as the standings do, and refuses a search", async () => {
    const y = yahoo({ roto: true });
    const out = await runTool("yahoo_analyze_trade", { team_key: "466.l.1004.t.1", give: [nm(mine[9]!)], get: [nm(other[12]!)], weeks: 200 }, y) as Record<string, any>;
    expect(out.partner).toBe("Roto Two");
    const t = out.analysis.trade;
    expect(t.partner).toBe("Roto Two");
    expect(typeof t.you.delta_expected_points).toBe("number");
    expect(y.calls.some((c) => c.includes("/standings"))).toBe(true);
    await expect(runTool("yahoo_analyze_trade", { team_key: "466.l.1004.t.1", search: true, partner: "Roto Two" }, yahoo({ roto: true }))).rejects.toThrow("roto");
  });
});
