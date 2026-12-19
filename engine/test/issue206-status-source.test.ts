import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { espnStatusLine, espnTag, withEspnStatuses } from "../src/espn-return";
import { runEngine } from "../src/yahoo/run-common";

/**
 * ANA-206 / DATA-95 (Daniel, Dec 19): the host's live status wins whenever the call read it (Yahoo-linked: `host_status`); the
 * nightly ESPN table only adds return dates and covers players that came with no status (a pasted roster, a browser fallback).
 */
const fixture = fx.players as unknown as PlayerSeason[];
const asOf = "2026-12-16";
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const mine = rank.slice(20, 33);
const [outP, dtdP, tagged, onIl] = mine as [number, number, number, number];
const snapshot: Snapshot = {
  version: 1, generated_at: `${asOf}T06:20:00Z`, reference_season: "2025-26",
  players: fixture.map((p) => ({ id: p.player_id, name: p.name, seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: p.averages }] })),
  injuries: { source: "espn", fetched_at: `${asOf}T06:20:00Z`, players: [
    { name: nm(outP), team: null, status: "Out", fantasy_status: "OUT", return_date: "2026-12-26" },
    { name: nm(dtdP), team: null, status: "Day-To-Day", return_date: null },
    { name: nm(tagged), team: null, status: "Out", return_date: "2026-12-30" },
    { name: nm(onIl), team: null, status: "Out", return_date: null },
  ] },
};
const roster = mine.map((i) => (i === tagged ? { name: nm(i), injury: "GTD" } : i === onIl ? { name: nm(i), status: "IL" as const } : { name: nm(i) }));
const league = { teams: 12, roster_spots: 13 };

describe("ANA-206: which status counts", () => {
  test("no host status: players that came with none take ESPN's, with ESPN's date", () => {
    const { input, used } = withEspnStatuses({ league, roster }, snapshot, asOf);
    const r = (i: number) => input.roster.find((x) => x.name === nm(i))!;
    expect(r(outP)).toMatchObject({ injury: "OUT", return_date: "2026-12-26" });
    expect(r(dtdP)).toMatchObject({ injury: "DTD" });
    expect(r(dtdP)).not.toHaveProperty("return_date");
    expect(used.map((u) => u.name)).toEqual([nm(outP), nm(dtdP)]);
  });
  test("a tag the request gives, and an IL slot, are never changed", () => {
    const { input } = withEspnStatuses({ league, roster }, snapshot, asOf);
    expect(input.roster.find((x) => x.name === nm(tagged))).toEqual({ name: nm(tagged), injury: "GTD" });
    expect(input.roster.find((x) => x.name === nm(onIl))).toEqual({ name: nm(onIl), status: "IL" });
  });
  test("host status (a Yahoo-linked call): ESPN's status is not used, so a player with no tag stays healthy", () => {
    const { input, used } = withEspnStatuses({ league, roster, host_status: true }, snapshot, asOf);
    expect(used).toEqual([]);
    expect(input.roster.find((x) => x.name === nm(outP))).toEqual({ name: nm(outP) });
  });
  test("scenarios are the user's and are not tagged", () => {
    const req = { league, roster, matchup: { scenarios: [{ name: nm(dtdP), back: "2026-12-18" }] } };
    const { input } = withEspnStatuses(req, snapshot, asOf);
    expect(input.matchup.scenarios[0]).toEqual({ name: nm(dtdP), back: "2026-12-18" });
  });
  test("the request is copied, never changed in place", () => {
    withEspnStatuses({ league, roster }, snapshot, asOf);
    expect(roster.find((x) => x.name === nm(outP))).toEqual({ name: nm(outP) });
  });
  test("through analyze(): the team check counts him out, names ESPN, and the output lists the players", () => {
    const pasted = analyzeLeague({ league, roster, as_of: asOf }, snapshot) as AnalyzeOutput;
    const linked = analyzeLeague({ league, roster, as_of: asOf, host_status: true }, snapshot) as AnalyzeOutput;
    expect(pasted.espn_statuses!.map((u) => u.name)).toEqual([nm(outP), nm(dtdP)]);
    expect(linked.espn_statuses).toBeUndefined();
    expect(pasted.assumptions[0]).toStartWith(`ESPN injury status used for ${nm(outP)} (out, ESPN return date`);
    expect(linked.assumptions.some((a) => a.startsWith("ESPN injury status"))).toBe(false);
  });
  test("every Yahoo-linked run marks the call as read from the host, so Yahoo's status wins", () => {
    const out = runEngine({ league, roster, as_of: asOf } as never, snapshot);
    expect(out.espn_statuses).toBeUndefined();
  });
  test("tags and the line", () => {
    expect(espnTag({ status: "Out", fantasy_status: null })).toBe("OUT");
    expect(espnTag({ status: "Day-To-Day", fantasy_status: "GTD" })).toBe("GTD");
    expect(espnTag({ status: "Out For Season", fantasy_status: null })).toBe("OFS");
    expect(espnTag({ status: "Doubtful", fantasy_status: null })).toBe("D");
    expect(espnTag({ status: "Active", fantasy_status: null })).toBeNull();
    expect(espnStatusLine([{ name: "A B", injury: "DTD" }], snapshot)).toBe("ESPN injury status used for A B (day-to-day): no status came with this player from the league (ESPN injury report as of Dec 16).");
  });
});
