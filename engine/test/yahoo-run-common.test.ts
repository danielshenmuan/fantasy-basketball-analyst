/** Issue #168: the shared pieces of every one-call Yahoo analysis. */
import { describe, expect, test } from "bun:test";
import { AnalysisError, applySaid, fillUntaken, trimResult } from "../src/yahoo/run-common";
import { snapshot } from "./daily-moves.fixture";

describe("trimResult", () => {
  const out = {
    team_card: { x: 1 }, standings_card: { y: 1 }, categories: { PTS: { total: 1.23456 } }, pool: [1, 2],
    names: [{ input: "A", status: "matched" }, { input: "B", status: "not_found", closest: ["Bb"] }],
    players: [{ name: "A", status: "active", counted: true, confidence: "low", effectiveGames: 3, seasonsUsed: ["x"], z: { PTS: 1.23456 }, note: "", basis: { basis: "s", role_change: { mpg: 30 } } }],
    matchup: { week_win_pct: 55, card: { a: 1 }, lineup_card: {} }, ranking: [{ category: "PTS", percentile: 40 }], warnings: ["w"], assumptions: ["a"],
  };
  const t = trimResult(out);
  test("drops card data, raw totals and the pool, keeps what is quoted", () => {
    expect(t.team_card).toBeUndefined(); expect(t.standings_card).toBeUndefined(); expect(t.categories).toBeUndefined(); expect(t.pool).toBeUndefined();
    expect(t.matchup).toEqual({ week_win_pct: 55 });
    expect(t.ranking).toEqual(out.ranking); expect(t.warnings).toEqual(["w"]); expect(t.assumptions).toEqual(["a"]);
  });
  test("keeps only the names that did not match", () => expect(t.names).toEqual([out.names[1]]));
  test("players: status, confidence, rounded values and the basis lines said out loud", () =>
    expect(t.players).toEqual([{ name: "A", status: "active", counted: true, confidence: "low", z: { PTS: 1.23 }, role_change: { mpg: 30 } }]));
  test("does not change its input", () => expect(out.team_card).toEqual({ x: 1 }));
});

describe("applySaid and fillUntaken", () => {
  test("a name on no roster stops the run", () => {
    expect(() => applySaid([{ name: "Nobody Here", plays: false }], [{ name: "A" }], [], snapshot)).toThrow(AnalysisError);
  });
  test("a side with no shots yet is 0 of 0 when the other side has some", () => {
    expect(fillUntaken({ you: { pts: 1 }, opponent: { fga: 10, fgm: 5 } }).you).toEqual({ pts: 1, fgm: 0, fga: 0 });
  });
});
