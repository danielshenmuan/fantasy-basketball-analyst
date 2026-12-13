import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { EACH_PUNT_NOTE } from "../src/analyze";
import { renderWaiverCard } from "../src/card-waiver";
import { renderTradeCard } from "../src/card";

/** Issue #73, revised by #98: in an each-category league a stated punt leaves the ranking alone; the punt fit sits beside it. */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) {
  const k = i % 7;
  days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
const candidates = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i)).slice(0, 9).map((i) => ({ name: nm(i) }));
const ELEVEN = ["FG%", "FT%", "3PM", "Points", "Rebounds", "Assists", "Steals", "Blocks", "Turnovers", "Assist/Turnover Ratio", "Double-Doubles"];
const EACH = { teams: 12, roster_spots: 13, format: "h2h_each_category" as const, categories: ELEVEN };
const LINE = 'Punting AST, A/T: moves are ranked on every category; "with your stated punt" counts the 9 kept categories only.';
const waiver = (punt?: string[]) => analyze({ league: EACH, roster, waiver: { weeks: 300, lineup_slots: 10, horizon_weeks: 1, candidates, top: 5, adds_left: 2, ...(punt ? { punt } : {}) } }, snapshot).waiver!;

describe("issue #73: each-category punt", () => {
  const withPunt = waiver(["Assists", "Assist/Turnover Ratio"]);
  const without = waiver();
  test("waiver: with a punt, one card line, and the assumption", () => {
    expect(withPunt.card!.notes).toContain(LINE);
    expect(renderWaiverCard(withPunt.card!)).toContain("Punting AST, A/T");
    expect(withPunt.assumptions).toContain(EACH_PUNT_NOTE);
    expect(withPunt.streaming_card!.notes.join(" ")).toContain("with your stated punt (AST, A/T)");
  });
  test("waiver: without a punt, no line", () => {
    expect(without.card!.notes.join(" ")).not.toContain("Punting");
    expect(without.assumptions).not.toContain(EACH_PUNT_NOTE);
  });
  test("the results are the same", () => {
    expect(withPunt.moves.map((m) => [m.add, m.delta_categories])).toEqual(without.moves.map((m) => [m.add, m.delta_categories]));
  });
  // Issue #120 supersedes the old line: with a stated punt the card counts the kept categories, overall beside it.
  test("trade: the punt line; the per-category bars are the kept categories (issue #120)", () => {
    const t = analyze({ league: EACH, roster, trade: { weeks: 300, lineup_slots: 10, horizon: "weeks", horizon_weeks: 1, give: [roster[0]!], get: [opponent[0]!], punt: ["AST", "A/T"] } }, snapshot).trade!;
    expect(t.card!.notes.join(" ")).toContain("With your stated punt (AST, A/T), the numbers count your 9 kept categories");
    const html = renderTradeCard(t.card!);
    expect(html).toContain("With your stated punt (AST, A/T)");
    expect(html).toContain("Overall, every category");
    const t0 = analyze({ league: EACH, roster, trade: { weeks: 300, lineup_slots: 10, horizon: "weeks", horizon_weeks: 1, give: [roster[0]!], get: [opponent[0]!] } }, snapshot).trade!;
    expect(t0.card!.notes.join(" ")).not.toContain("punt");
    expect(t.card!.categories!.map((c) => c.name)).not.toContain("AST");
    expect(t0.card!.categories!.map((c) => c.name)).toContain("AST");
    expect(t.card!.headline!.basis).toBe("punt");
    expect(t.card!.headline!.delta_points).toBe(t.you!.each_punt_fit!.delta_categories);
    expect(t.card!.headline!.overall!.delta_points).toBe(t0.card!.headline!.delta_points);
  }, 60000);
});
