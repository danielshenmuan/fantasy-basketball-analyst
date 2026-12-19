/**
 * Yahoo-linked mode (ANA: plugin connector). Every fixture is a made-up league in Yahoo's response shape: no real Yahoo data.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { parseGameWeeks, parseRoster } from "../src/yahoo/vendor/reader";
import { dayStats, injuryTag, linkedLeague, playedAny, withoutToday, linkedMatchup, madeAttempted, remainingMatchups, rotoTotals, scoredCategories, statusChanges, teamPeriods, toPlayerRef } from "../src/yahoo/map";
import { easternToday, runTool, setSignInWait, TOOLS, type Getter } from "../src/yahoo/tools";
import { handle } from "../src/yahoo/server";

const raw = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "yahoo", name), "utf8");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fx = (name: string) => parseYahooXml(raw(name)) as any;

/** A fake Yahoo: each path pattern answers with a fixture; every call is recorded. */
function fakeYahoo(routes: [RegExp, string][]): Getter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async get<T>(path: string): Promise<T> {
      calls.push(path);
      const hit = routes.find(([re]) => re.test(path));
      if (!hit) throw new Error(`no fixture for ${path}`);
      return fx(hit[1]) as T;
    },
  };
}

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "fa-yahoo-"));
  process.env.FANTASY_ANALYST_HOME = home;
  for (const k of ["YAHOO_CLIENT_ID", "YAHOO_CLIENT_SECRET", "YAHOO_CONSUMER_KEY", "YAHOO_CONSUMER_SECRET", "YAHOO_OAUTH2_FILE"]) delete process.env[k];
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe("players", () => {
  const players = parseRoster(fx("roster.xml")).players;
  test("IL slot, injury tags, positions without Util", () => {
    const [a, b, c] = players.map((p) => toPlayerRef(p));
    expect(a).toMatchObject({ name: "Alpha Player", positions: ["PG", "SG", "G"], slot: "PG" });
    expect(a!.injury).toBeUndefined();
    expect(b).toMatchObject({ name: "Beta Player", status: "IL", injury: "OUT", yahoo_status: "O", injury_note: "Wrist" });
    expect(c).toMatchObject({ injury: "GTD", news_flag: true, slot: "BN" });
    expect(c!.status).toBeUndefined();
  });
  test("Yahoo's status beats the IL slot: a healthy player in IL counts as active", () => {
    const healthyInIl = { ...players[0]!, slot: "IL" };
    const ref = toPlayerRef(healthyInIl);
    expect(ref.status).toBeUndefined();
    expect(ref.il_slot_but_healthy).toBe(true);
  });
  test("unknown status codes are questionable", () => {
    expect(injuryTag({ status: "Q", status_code: "NEWCODE" })).toBe("GTD");
    // Issue #191: Yahoo's own P / D / OFS codes are kept apart
    expect(injuryTag({ status: "Q", status_code: "P" })).toBe("PROBABLE");
    expect(injuryTag({ status: "Q", status_code: "D" })).toBe("DOUBTFUL");
    expect(injuryTag({ status: "Q", status_code: "OFS" })).toBe("OFS");
    expect(injuryTag({ status: "Q", status_code: "DTD" })).toBe("DTD");
    expect(injuryTag({ status: "O", status_code: "O" })).toBe("OUT");
    expect(injuryTag({ status: "OK", status_code: "" })).toBeUndefined();
  });
  test("made/attempted strings", () => {
    expect(madeAttempted("373/795")).toEqual([373, 795]);
    expect(madeAttempted("-/-")).toBeNull();
    expect(madeAttempted(373)).toBeNull();
  });
});

describe("league settings -> league card", () => {
  const weeks = parseGameWeeks(fx("game-weeks-full.xml"));
  test("category league", () => {
    const l = linkedLeague(fx("settings-full.xml"), weeks);
    expect(l.league).toEqual({
      teams: 12, roster_spots: 13, slots: ["PG", "SG", "G", "SF", "PF", "F", "C", "C", "UTIL", "UTIL"], il_slots: 3,
      il_eligible_statuses: ["OUT", "INJ"], format: "h2h_each_category",
      categories: ["FG%", "FT%", "3PTM", "PTS", "REB", "AST", "ST", "BLK", "TO"], lineup_lock: "daily",
      matchup_periods: [{ start: "2026-11-30", end: "2026-12-13" }], season_end: "2027-03-28", season_start: "2026-10-20",
      playoffs: { first_week: "2027-03-08", teams: 6 }, trade_review: "league_vote",
    });
    expect(l.card).toMatchObject({ starters: 10, bench_spots: 3, weekly_add_limit: 4, trade_deadline: "2027-02-20", playoffs: { start_week: 20, weeks: 3 } });
    expect(l.notes.join(" ")).toContain("IL+");
    expect(JSON.stringify(l)).not.toContain("example.com");
  });
  test("points league: weights, no playoffs, weekly deadline not guessed", () => {
    const l = linkedLeague(fx("settings-points.xml"), weeks);
    expect(l.league.format).toBe("points");
    expect(l.league.scoring).toEqual({ PTS: 1, REB: 1.2, AST: 1.5, TO: -1 });
    expect(l.league.categories).toBeUndefined();
    expect(l.league.lineup_lock).toBeUndefined();
    expect(l.league.playoffs).toBeUndefined();
    expect(l.league.trade_review).toBe("commissioner");
    expect(l.notes.join(" ")).toContain("daily or weekly");
  });
});

describe("matchup", () => {
  test("the user's matchup only, with made and attempted shots", () => {
    const m = linkedMatchup(fx("scoreboard.xml"), "466.l.1001.t.3")!;
    expect(m).toMatchObject({ week: 7, week_start: "2026-11-30", period_end: "2026-12-13", status: "midevent", opponent_team_key: "466.l.1001.t.7", opponent_name: "Test Team G" });
    expect(m.so_far!.you).toEqual({ fgm: 373, fga: 795, fg_pct: 0.469, ftm: 150, fta: 190, ft_pct: 0.789, fg3m: 101, pts: 997, reb: 410, ast: 230, stl: 70, blk: 44, tov: 120 });
    expect(m.so_far!.opponent.fgm).toBe(350);
    expect(m.so_far!.opponent.ftm).toBeUndefined();
    expect(JSON.stringify(m)).not.toContain("Other One");
  });
  test("A/T league: turnovers worked out from assists and A/T, with a note (live finding Dec 13)", () => {
    const m = linkedMatchup(fx("scoreboard-at.xml"), "466.l.1005.t.1")!;
    expect(m.so_far!.you.tov).toBe(83);
    expect(m.so_far!.opponent.tov).toBe(76);
    expect(m.so_far!.you.tov_from_ratio).toBeUndefined();
    expect(m.notes.join(" ")).toContain("A/T");
  });
  test("A/T blank: turnovers left out, with a note", () => {
    const zero = fx("scoreboard-at.xml");
    for (const t of zero.fantasy_content.league.scoreboard.matchups.matchup.teams.team) {
      for (const st of t.team_stats.stats.stat) if (st.stat_id === 20) st.value = "-";
    }
    const m = linkedMatchup(zero, "466.l.1005.t.1")!;
    expect(m.so_far!.you.tov).toBeUndefined();
    expect(m.so_far!.you.tov_unknown).toBeUndefined();
    expect(m.notes.join(" ")).toContain("could not be worked out");
  });
  test("an undrafted league's all-zero matchup is not a live score", () => {
    expect(linkedMatchup(fx("scoreboard-empty.xml"), "466.l.1006.t.1")!.so_far).toBeNull();
  });
  test("two-week periods from the league's own schedule", () => {
    expect(teamPeriods(fx("team-matchups.xml"))).toEqual([{ start: "2026-11-30", end: "2026-12-13" }]);
  });
  test("remaining regular-season matchups", () => {
    expect(remainingMatchups(fx("team-matchups.xml"), "466.l.1001.t.3", 20)).toEqual([
      { week: 7, week_start: "2026-11-30", opponent_team_key: "466.l.1001.t.7", opponent_name: "Test Team G", status: "midevent" },
      { week: 8, week_start: "2026-12-14", opponent_team_key: "466.l.1001.t.4", opponent_name: "Test Team B", status: "preevent" },
    ]);
  });
  test("roto totals by the league's names, with FGM/FGA", () => {
    const t = rotoTotals(fx("standings-roto.xml"), scoredCategories(fx("settings-roto.xml")));
    expect(t[0]).toEqual({ team_key: "466.l.1004.t.1", team: "Roto One", totals: { FGM: 1200, FGA: 2500, "FG%": 0.48, PTS: 3200, ST: 210 } });
  });
});

describe("status alerts", () => {
  const players = parseRoster(fx("roster.xml")).players;
  test("first check records, later checks report changes; old state is ignored", () => {
    const first = statusChanges(null, "466.l.1001.t.3", players, "2026-12-10T12:00:00Z");
    expect(first.first_check).toBe(true);
    expect(first.changes).toEqual([]);
    const later = players.map((p) => (p.name === "Alpha Player" ? { ...p, status: "Q" as const, status_code: "GTD", injury_note: "Ankle" } : p)).filter((p) => p.name !== "Gamma Player");
    const second = statusChanges(first.state, "466.l.1001.t.3", later, "2026-12-11T12:00:00Z");
    expect(second.changes).toEqual([
      { name: "Alpha Player", player_key: "466.p.1", from: "healthy", to: "GTD", injury_note: "Ankle", kind: "status" },
      { name: "Gamma Player", player_key: "466.p.3", from: "GTD", to: "not on roster", kind: "removed" },
    ]);
    const stale = statusChanges(first.state, "466.l.1001.t.3", later, "2027-01-20T12:00:00Z");
    expect(stale.first_check).toBe(true);
  });
});

describe("tools", () => {
  const yahoo = () => fakeYahoo([
    [/\/users;use_login=1\/games;game_keys=nba\/teams$/, "my-teams.xml"],
    [/\/users;use_login=1\/games;game_keys=nba\/leagues$/, "my-leagues.xml"],
    [/\/league\/466\.l\.1001\/settings$/, "settings-full.xml"],
    [/\/game\/466\/game_weeks$/, "game-weeks-full.xml"],
    [/\/league\/466\.l\.1001\/scoreboard/, "scoreboard.xml"],
    [/\/team\/466\.l\.1001\.t\.\d+\/roster/, "roster.xml"],
    [/\/league\/466\.l\.1001\/teams\/roster(;date=\d{4}-\d{2}-\d{2})?$/, "all-rosters.xml"],
    [/\/team\/466\.l\.1001\.t\.3\/stats;type=date;date=/, "day-stats.xml"],
    [/\/team\/466\.l\.1001\.t\.7\/stats;type=date;date=/, "day-stats-none.xml"],
    [/\/league\/466\.l\.1001\/players;/, "free-agents.xml"],
    [/\/league\/466\.l\.1001\/standings$/, "league-misc.xml"],
    [/\/team\/466\.l\.1001\.t\.3\/matchups$/, "team-matchups.xml"],
  ]);

  test("every tool has a schema and a description", () => {
    for (const t of TOOLS) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(20);
    }
  });

  test("my teams: format, keys, no emails, attribution", async () => {
    const y = yahoo();
    const out = (await runTool("yahoo_my_teams", {}, y)) as { teams: unknown[]; attribution: string };
    expect(out.teams[0]).toEqual({ league_key: "466.l.1001", league_name: "Test League One", team_key: "466.l.1001.t.3", team_name: "Test Team A", teams: 14, format: "h2h_each_category", season: 2026 });
    expect(out.attribution).toContain("Fantasy data provided by Yahoo Fantasy");
    expect(JSON.stringify(out)).not.toContain("@");
    expect(y.calls.length).toBe(2);
  });

  test("league rosters exclude the user's team and carry positions but no stats (#158)", async () => {
    const out = (await runTool("yahoo_league_rosters", { league_key: "466.l.1001", my_team_key: "466.l.1001.t.3" }, yahoo())) as { league_rosters: unknown[] };
    expect(out.league_rosters).toEqual([
      { team: "Test Team B", team_key: "466.l.1001.t.4", roster: [{ name: "Zeta Player", positions: ["C"], slot: "IL", status: "IL", injury: "INJ" }, { name: "Eta Player", positions: ["SG"], slot: "SG", injury: "DTD" }] },
      { team: "Test Team G", team_key: "466.l.1001.t.7", roster: [{ name: "Theta Player", positions: ["SF", "PF"], slot: "BN" }] },
    ]);
  });

  test("matchup: opponent roster and live score in 2 calls (outside the matchup's days)", async () => {
    setSystemTime(new Date("2026-12-20T18:00:00Z"));
    try {
      const y = yahoo();
      const out = (await runTool("yahoo_matchup", { team_key: "466.l.1001.t.3" }, y)) as Record<string, unknown>;
      expect(out).toMatchObject({ found: true, week_start: "2026-11-30", period_end: "2026-12-13", opponent_name: "Test Team G", today: "2026-12-20" });
      expect((out.opponent as unknown[]).length).toBe(3);
      expect(y.calls).toEqual(["/league/466.l.1001/scoreboard", "/team/466.l.1001.t.7/roster;date=2026-12-20"]);
      expect(out.so_far_before_today).toBeUndefined();
    } finally { setSystemTime(); }
  });

  test("#140 matchup during tonight's games: the live score without today, exact from made/attempted", async () => {
    setSystemTime(new Date("2026-12-13T02:30:00Z")); // 9:30 PM ET on Dec 12
    try {
      const y = yahoo();
      const out = (await runTool("yahoo_matchup", { team_key: "466.l.1001.t.3" }, y)) as { so_far: { you: Record<string, number>; opponent: Record<string, number> }; so_far_before_today: { you: Record<string, number>; opponent: Record<string, number> }; notes: string[]; today: string };
      expect(out.today).toBe("2026-12-12");
      expect(y.calls).toContain("/team/466.l.1001.t.3/stats;type=date;date=2026-12-12");
      expect(y.calls).toContain("/team/466.l.1001.t.7/stats;type=date;date=2026-12-12");
      const b = out.so_far_before_today.you;
      expect(b).toMatchObject({ fgm: 360, fga: 770, ftm: 144, fta: 182, fg3m: 97, pts: 961, reb: 396, ast: 221, stl: 68, blk: 43, tov: 115 });
      expect(b.fg_pct).toBe(Math.round((360 / 770) * 1000) / 1000);
      expect(out.so_far_before_today.opponent).toEqual(Object.fromEntries(Object.entries(out.so_far.opponent).filter(([k]) => !k.endsWith("_pct") || k === "fg_pct")));
      expect(out.so_far.you.pts).toBe(997);
      expect(out.notes.join(" ")).toContain("use so_far_before_today with games_left counted from today");
    } finally { setSystemTime(); }
  });

  test("#141 today is US Eastern: just after midnight ET is the new day, while Yahoo's Pacific day is still the old one", () => {
    expect(easternToday(new Date("2026-12-13T06:43:00Z"))).toBe("2026-12-13");
    expect(easternToday(new Date("2026-12-13T04:59:00Z"))).toBe("2026-12-12");
  });

  test("#141 a roster read sends today's Eastern date, and falls back to Yahoo's day when that date fails (a past season)", async () => {
    setSystemTime(new Date("2026-12-13T06:43:00Z"));
    try {
      const y = yahoo();
      await runTool("yahoo_roster", { team_key: "466.l.1001.t.3" }, y);
      expect(y.calls).toEqual(["/team/466.l.1001.t.3/roster;date=2026-12-13"]);
      const calls: string[] = [];
      const past: Getter = { async get<T>(path: string): Promise<T> { calls.push(path); if (path.includes(";date=")) throw new Error("Yahoo 400"); return fx("roster.xml") as T; } };
      const out = (await runTool("yahoo_roster", { team_key: "410.l.9.t.1" }, past)) as { roster: unknown[] };
      expect(calls).toEqual(["/team/410.l.9.t.1/roster;date=2026-12-13", "/team/410.l.9.t.1/roster"]);
      expect(out.roster.length).toBeGreaterThan(0);
    } finally { setSystemTime(); }
  });

  test("#146 a league reads its own season's weeks", async () => {
    const y = yahoo();
    await runTool("yahoo_league", { league_key: "466.l.1001" }, y);
    expect(y.calls).toContain("/game/466/game_weeks");
    expect(y.calls.some((c) => c.includes("/game/nba/"))).toBe(false);
  });

  test("free agents: one list per sort, category ids, waivers flagged, unknown sorts skipped", async () => {
    const y = yahoo();
    const out = (await runTool("yahoo_free_agents", { league_key: "466.l.1001", sorts: ["AST", "Turnovers", "yahoo_rank", "Bogus"], window: "last30" }, y)) as { candidate_lists: { by: string; window: string; players: Record<string, unknown>[] }[]; notes: string[] };
    expect(out.candidate_lists.map((l) => [l.by, l.window])).toEqual([["AST", "last30"], ["yahoo_rank", "last30"]]);
    expect(y.calls[0]).toBe("/league/466.l.1001/players;status=A;sort=16;sort_type=lastmonth;count=25;out=percent_owned,ranks,ownership");
    expect(y.calls.length).toBe(2);
    expect(y.calls[1]).toContain("sort=AR");
    expect(out.candidate_lists[0]!.players[0]).toMatchObject({ name: "Delta Player", positions: ["PF", "C"], rank: 88, pct_rostered: 20 });
    expect(out.candidate_lists[0]!.players[1]).toMatchObject({ name: "Epsilon Player", injury: "Q", on_waivers: true });
    expect(out.notes.join(" ")).toContain("Bogus");
    expect(out.notes.join(" ")).toContain("Turnovers is lower-is-better");
  });

  test("streaming asks for free agents only", async () => {
    const y = yahoo();
    await runTool("yahoo_free_agents", { league_key: "466.l.1001", sorts: ["REB"], free_agents_only: true }, y);
    expect(y.calls[0]).toContain("status=FA;sort=15;sort_type=lastweek");
  });

  test("outlook: record, others' records, remaining with rosters, playoffs", async () => {
    const out = (await runTool("yahoo_outlook", { team_key: "466.l.1001.t.3" }, yahoo())) as { outlook: Record<string, unknown> };
    expect(out.outlook.record).toEqual({ wins: 40, losses: 20, ties: 3 });
    expect(out.outlook.standings).toEqual([{ team: "Test Team B", wins: 35, losses: 25, ties: 3 }]);
    const rem = out.outlook.remaining as { week_start: string; opponent_name: string; opponent: unknown[] }[];
    expect(rem.map((r) => [r.week_start, r.opponent_name, r.opponent.length])).toEqual([["2026-11-30", "Test Team G", 1], ["2026-12-14", "Test Team B", 2]]);
    expect(out.outlook.playoffs).toEqual({ teams: 6, first_week: "2027-03-08" });
  });

  test("league with team_key: periods from its own schedule; without: a note", async () => {
    const y = yahoo();
    const withTeam = (await runTool("yahoo_league", { league_key: "466.l.1001", team_key: "466.l.1001.t.3" }, y)) as { league: { matchup_periods: unknown[] }; notes: string[] };
    expect(withTeam.league.matchup_periods).toEqual([{ start: "2026-11-30", end: "2026-12-13" }]);
    expect(y.calls).toContain("/team/466.l.1001.t.3/matchups");
    const without = (await runTool("yahoo_league", { league_key: "466.l.1001" }, yahoo())) as { notes: string[] };
    expect(without.notes.join(" ")).toContain("pass team_key");
  });

  test("an undrafted league says so", async () => {
    const y = fakeYahoo([[/scoreboard/, "scoreboard-empty.xml"], [/roster/, "roster-empty.xml"]]);
    const m = (await runTool("yahoo_matchup", { team_key: "466.l.1006.t.1" }, y)) as { so_far: unknown; notes: string[] };
    expect(m.so_far).toBeNull();
    expect(m.notes.join(" ")).toContain("may not have drafted");
    const r = (await runTool("yahoo_roster", { team_key: "466.l.1006.t.2" }, y)) as { notes: string[] };
    expect(r.notes.join(" ")).toContain("may not have drafted");
  });

  test("bad keys are refused before any call", async () => {
    const y = yahoo();
    await expect(runTool("yahoo_roster", { team_key: "466.l.1001/../x" }, y)).rejects.toThrow("Bad team key");
    expect(y.calls).toEqual([]);
  });

  test("status alerts keep only the user's own players, privately", async () => {
    const out = (await runTool("yahoo_status_changes", { team_key: "466.l.1001.t.3" }, yahoo())) as { first_check: boolean };
    expect(out.first_check).toBe(true);
    const path = join(home, "yahoo-status.json");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8")).teams["466.l.1001.t.3"].players)).toEqual(["466.p.1", "466.p.2", "466.p.3"]);
    // A second league's check keeps the first league's state (bug found Dec 13: one team only).
    const other = (await runTool("yahoo_status_changes", { team_key: "466.l.1001.t.4" }, yahoo())) as { first_check: boolean };
    expect(other.first_check).toBe(true);
    const again = (await runTool("yahoo_status_changes", { team_key: "466.l.1001.t.3" }, yahoo())) as { first_check: boolean };
    expect(again.first_check).toBe(false);
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8")).teams).sort()).toEqual(["466.l.1001.t.3", "466.l.1001.t.4"]);
  });

  test("standings and outlook in a league that has not started say so", async () => {
    const y = fakeYahoo([[/standings$/, "standings-empty.xml"]]);
    const out = (await runTool("yahoo_standings", { league_key: "466.l.1006" }, y)) as { notes?: string[] };
    expect(out.notes?.join(" ")).toContain("Do not run the outlook");
    const started = (await runTool("yahoo_standings", { league_key: "466.l.1001" }, yahoo())) as { notes?: string[] };
    expect(started.notes).toBeUndefined();
  });

  test("no route at all: says so and points to page reading", async () => {
    process.env.FANTASY_ANALYST_YAHOO_BROKER = "off";
    try {
      await expect(runTool("yahoo_my_teams", {})).rejects.toThrow("read Yahoo pages instead");
      const c = (await runTool("yahoo_connection", {})) as { signed_in: boolean; next: string };
      expect(c.signed_in).toBe(false);
      expect(c.next).toContain("reading-a-league");
    } finally {
      delete process.env.FANTASY_ANALYST_YAHOO_BROKER;
    }
  });

  test("no app keys: sign-in goes through the site, which swaps the code and refreshes; the secret never appears", async () => {
    process.env.FANTASY_ANALYST_YAHOO_BROKER = "https://site.example";
    process.env.FANTASY_ANALYST_YAHOO_LOOPBACK = "off";
    const real = globalThis.fetch;
    const seen: { url: string; body: string }[] = [];
    let n = 0;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      seen.push({ url: u, body: String(init?.body ?? "") });
      if (u.startsWith("https://site.example/api/plugin/yahoo/")) {
        n++;
        // The first token is almost expired, so the next tool call refreshes through the site.
        return new Response(JSON.stringify({ access_token: `at${n}`, refresh_token: "rt", expires_in: n === 1 ? 60 : 3600 }), { status: 200 });
      }
      if (u.includes("game_keys=nba/teams")) return new Response(raw("my-teams.xml"), { status: 200 });
      if (u.includes("game_keys=nba/leagues")) return new Response(raw("my-leagues.xml"), { status: 200 });
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    try {
      const c = (await runTool("yahoo_connection", {})) as { route: string; next: string };
      expect(c.route).toContain("League History site");
      const start = (await runTool("yahoo_sign_in", {})) as { url: string };
      expect(start.url).toBe("https://site.example/api/plugin/yahoo/start");
      const done = (await runTool("yahoo_finish_sign_in", { code: "abc123" })) as { teams: unknown[] };
      expect(done.teams.length).toBe(2);
      expect(seen[0]).toEqual({ url: "https://site.example/api/plugin/yahoo/token", body: JSON.stringify({ code: "abc123" }) });
      const saved = JSON.parse(readFileSync(join(home, "yahoo-token.json"), "utf8"));
      expect(saved.via).toBe("site");
      expect(statSync(join(home, "yahoo-token.json")).mode & 0o777).toBe(0o600);
      expect(saved.access_token).toBe("at2"); // a near-expired first token is refreshed through the site at once
      const tokenFile = join(home, "yahoo-token.json");
      writeFileSync(tokenFile, JSON.stringify({ ...saved, expires_at: 0 }));
      seen.length = 0;
      await runTool("yahoo_my_teams", {});
      expect(seen[0]).toEqual({ url: "https://site.example/api/plugin/yahoo/refresh", body: JSON.stringify({ refresh_token: "rt" }) });
      expect(seen.some((x) => x.url.includes("api.login.yahoo.com"))).toBe(false);
      expect(JSON.parse(readFileSync(join(home, "yahoo-token.json"), "utf8")).access_token).toBe("at3");
    } finally {
      globalThis.fetch = real;
      delete process.env.FANTASY_ANALYST_YAHOO_BROKER;
      delete process.env.FANTASY_ANALYST_YAHOO_LOOPBACK;
      rmSync(join(home, "yahoo-token.json"), { force: true });
    }
  });

  test("ANA-152: on this computer the sign-in connects by itself; a wrong check value is refused; pasting still works", async () => {
    process.env.FANTASY_ANALYST_YAHOO_BROKER = "https://site.example";
    const real = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("http://127.0.0.1:")) return real(url, init);
      seen.push(u + " " + String(init?.body ?? ""));
      if (u.startsWith("https://site.example/api/plugin/yahoo/")) return new Response(JSON.stringify({ access_token: "atL", refresh_token: "rtL", expires_in: 3600 }), { status: 200 });
      if (u.includes("game_keys=nba/teams")) return new Response(raw("my-teams.xml"), { status: 200 });
      if (u.includes("game_keys=nba/leagues")) return new Response(raw("my-leagues.xml"), { status: 200 });
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    try {
      const start = (await runTool("yahoo_sign_in", {})) as { url: string; connects_by_itself: boolean };
      expect(start.connects_by_itself).toBe(true);
      const u = new URL(start.url);
      expect(`${u.origin}${u.pathname}`).toBe("https://site.example/api/plugin/yahoo/start");
      const port = u.searchParams.get("port")!, n = u.searchParams.get("n")!;
      expect(Number(port)).toBeGreaterThanOrEqual(1024);
      expect(n).toMatch(/^[A-Za-z0-9]{16,64}$/);
      // A hand-off with the wrong check value is refused and changes nothing.
      const bad = await real(`http://127.0.0.1:${port}/yahoo/callback?code=abc123&n=${"x".repeat(n.length)}`);
      expect(bad.status).toBe(400);
      expect(seen.length).toBe(0);
      // The browser hands the code over while finish waits for it.
      const waiting = runTool("yahoo_finish_sign_in", {}) as Promise<{ signed_in: boolean; teams: unknown[] }>;
      const ok = await real(`http://127.0.0.1:${port}/yahoo/callback?code=abc123&n=${n}`);
      expect(ok.status).toBe(200);
      const okText = await ok.text();
      expect(okText).toContain("Yahoo is connected");
      expect(okText).not.toContain("Claude"); // WEB-20: any AI chat
      const done = await waiting;
      expect(done.signed_in).toBe(true);
      expect(done.teams.length).toBe(2);
      expect(seen[0]).toBe(`https://site.example/api/plugin/yahoo/token ${JSON.stringify({ code: "abc123" })}`);
      expect(JSON.parse(readFileSync(join(home, "yahoo-token.json"), "utf8")).via).toBe("site");
      // Answered once: the listener is closed now.
      await expect(real(`http://127.0.0.1:${port}/yahoo/callback?code=abc123&n=${n}`)).rejects.toThrow();
      // Pasting still works, and closes a listener still waiting.
      const again = (await runTool("yahoo_sign_in", {})) as { url: string };
      const port2 = new URL(again.url).searchParams.get("port")!;
      const pasted = (await runTool("yahoo_finish_sign_in", { code: "def456" })) as { signed_in: boolean };
      expect(pasted.signed_in).toBe(true);
      await expect(real(`http://127.0.0.1:${port2}/yahoo/callback?code=x&n=y`)).rejects.toThrow();
      // ANA-156: a paste while a no-code finish is still waiting ends that wait as signed in.
      await runTool("yahoo_sign_in", {});
      const waiting2 = runTool("yahoo_finish_sign_in", {}) as Promise<{ signed_in: boolean }>;
      await runTool("yahoo_finish_sign_in", { code: "ghi789" });
      expect((await waiting2).signed_in).toBe(true);
      // Nothing waiting: finish with no code says so.
      await expect(runTool("yahoo_finish_sign_in", {})).rejects.toThrow(/No sign-in is waiting/);
    } finally {
      globalThis.fetch = real;
      delete process.env.FANTASY_ANALYST_YAHOO_BROKER;
      rmSync(join(home, "yahoo-token.json"), { force: true });
    }
  });

  test("ANA-152: finish with no code gives up politely when the hand-off never comes", async () => {
    process.env.FANTASY_ANALYST_YAHOO_BROKER = "https://site.example";
    setSignInWait(200);
    try {
      await runTool("yahoo_sign_in", {});
      const out = (await runTool("yahoo_finish_sign_in", {})) as { signed_in: boolean; waiting: boolean };
      expect(out).toMatchObject({ signed_in: false, waiting: true });
    } finally {
      setSignInWait(120_000);
      delete process.env.FANTASY_ANALYST_YAHOO_BROKER;
    }
  });
});

describe("MCP server", () => {
  async function call(m: Record<string, unknown>): Promise<Record<string, unknown>> {
    const out: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((s: string) => { out.push(s); return true; }) as typeof process.stdout.write;
    try { await handle({ jsonrpc: "2.0", ...m }); } finally { process.stdout.write = write; }
    return out.length ? JSON.parse(out.join("")) : {};
  }
  test("initialize, tools/list, a tool error as isError, unknown method", async () => {
    const init = await call({ id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    expect((init.result as Record<string, unknown>).protocolVersion).toBe("2025-03-26");
    const list = await call({ id: 2, method: "tools/list" });
    expect(((list.result as { tools: { name: string }[] }).tools).map((t) => t.name)).toContain("yahoo_matchup");
    const res = await call({ id: 3, method: "tools/call", params: { name: "yahoo_my_teams", arguments: {} } });
    expect((res.result as { isError: boolean }).isError).toBe(true);
    expect(await call({ method: "notifications/initialized" })).toEqual({});
    expect(((await call({ id: 4, method: "nope" })).error as { code: number }).code).toBe(-32601);
  });
});

describe("built connector with the MCP SDK client", () => {
  test("lists tools and answers a call over stdio", async () => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
    const transport = new StdioClientTransport({
      command: "node",
      args: [join(import.meta.dir, "..", "..", "skills", "analyst", "scripts", "yahoo-connector.mjs")],
      env: { PATH: process.env.PATH ?? "", FANTASY_ANALYST_HOME: home },
    });
    const client = new Client({ name: "test", version: "0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools.length).toBe(TOOLS.length);
      const res = await client.callTool({ name: "yahoo_connection", arguments: {} });
      expect(JSON.parse((res.content as { text: string }[])[0]!.text).signed_in).toBe(false);
    } finally {
      await client.close();
    }
  }, 20000);
});

describe("#140 the live score without today", () => {
  test("counts subtract; percentages rebuilt from made/attempted; a percentage alone is left out and named", () => {
    const r = withoutToday({ fgm: 100, fga: 200, fg_pct: 0.5, ft_pct: 0.8, pts: 300, points: 5 }, { fgm: 10, fga: 20, pts: 30 });
    expect(r.stats).toEqual({ fgm: 90, fga: 180, fg_pct: 0.5, pts: 270 });
    expect(r.lost).toEqual(["ft_pct"]);
  });
  test("points (a points league's total) subtract when today's stats carry them", () => {
    expect(withoutToday({ pts: 300, points: 610.5 }, { pts: 30, points: 61.5 }).stats).toEqual({ pts: 270, points: 549 });
  });
  test("a day with dashes is nothing played", () => {
    expect(playedAny(dayStats(fx("day-stats-none.xml")))).toBe(false);
    expect(playedAny(dayStats(fx("day-stats.xml")))).toBe(true);
  });
});

describe("#147 a healthy player in an IL slot is named", () => {
  test("yahoo_roster notes him; an injured player in IL gets no note", async () => {
    const healthy = raw("roster.xml").replace("<status>O</status><status_full>Out (short-term injury)</status_full><injury_note>Wrist</injury_note>", "");
    const y: Getter = { async get<T>(): Promise<T> { return parseYahooXml(healthy) as T; } };
    const out = (await runTool("yahoo_roster", { team_key: "466.l.1001.t.3" }, y)) as { roster: { name: string; il_slot_but_healthy?: boolean }[]; notes: string[] };
    expect(out.roster.find((p) => p.name === "Beta Player")!.il_slot_but_healthy).toBe(true);
    expect(out.notes).toEqual(["Beta Player sits in an IL slot but Yahoo lists him healthy, so he counts as an active player: the roster is one over until he is moved back or someone is dropped."]);
    const y2: Getter = { async get<T>(): Promise<T> { return fx("roster.xml") as T; } };
    expect(((await runTool("yahoo_roster", { team_key: "466.l.1001.t.3" }, y2)) as { notes: string[] }).notes).toEqual([]);
  });
});
