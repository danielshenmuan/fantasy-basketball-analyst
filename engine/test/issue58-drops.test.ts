import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { buildDailyStreamingCard } from "../src/card-streaming";
import { cap } from "../src/card";
import { costsMoreThanItGains, DROP_MARGIN, dropCostText, weeksAfter } from "../src/dropguard";

/**
 * Issue #58: who a streaming move may drop. Same fixture as issue #57 (the multi-day plan, issue #44). A schedule built so that streaming pays: MIA plays the first three days of each week,
 * PHX the last four, the others every other day. Week Mon 2026-11-23 to Sun 11-29; a two-week period runs to Sun 12-06.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 14; i++) {
  const k = i % 7;
  days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const };
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
const strong = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i)).slice(0, 9).map((i) => ({ name: nm(i) }));
const weak = rank.slice(55, 75).map((i) => ({ name: nm(i) }));
type R = { name: string; injury?: string; status?: "IL" };
const go = (r: R[], stream: object, lg: object = {}) =>
  analyze({ league: { ...league, ...lg }, roster: r, as_of: day(0), team_name: "Downtown Splash", matchup: { week_start: day(0), weeks: 800, lineup_slots: 10, opponent, week_label: "Week 6", daily: { stream: { candidates: strong, adds_left: 1, ...stream } } } }, snapshot).matchup!.daily!;
const card = (d: ReturnType<typeof go>) => renderStreamingCard(buildDailyStreamingCard(d, { teamName: "Downtown Splash" })!);
const star = nm(rank[0]!);

describe("issue #58: a player clearly better for the rest of the season is never dropped for a streamer", () => {
  const d = go([{ name: star }, ...roster.slice(1)], { candidates: weak });
  test("the star is not a drop in any move, and is listed as never dropped", () => {
    expect(d.streaming!.moves.length).toBeGreaterThan(0);
    expect(d.streaming!.moves.every((m) => m.drop !== star)).toBe(true);
    expect(d.stream_plan!.steps.every((x) => x.drop !== star)).toBe(true);
    expect(d.streaming!.never_dropped).toContain(star);
  });
  test("the rule: drops allowed only at most DROP_MARGIN above the streamer", () => {
    expect(DROP_MARGIN).toBe(1.5);
  });
});

describe("issue #58: keep and droppable", () => {
  test("keep: never dropped", () => {
    const free = go(roster, {});
    const kept = free.streaming!.moves[0]!.drop!;
    const d = go(roster, { keep: [kept] });
    expect(d.streaming!.moves.every((m) => m.drop !== kept)).toBe(true);
    expect(d.streaming!.never_dropped).toContain(kept);
  });
  test("droppable: only those players are dropped", () => {
    const only = roster[5]!.name;
    const d = go(roster, { droppable: [only] });
    expect(d.streaming!.moves.every((m) => m.drop === only)).toBe(true);
  });
  test("nobody may be dropped: no move, and the card says No drop is worth it", () => {
    const d = go(roster, { droppable: [] });
    expect(d.streaming!.moves).toEqual([]);
    expect(d.streaming!.no_drop).toBe(true);
    expect(card(d)).toContain("No drop is worth it.");
  });
  test("with an open roster spot there is always a move, so no such sentence", () => {
    const d = go(roster, { droppable: [], open_spot: true });
    expect(d.streaming!.no_drop).toBeUndefined();
    expect(d.streaming!.moves.every((m) => m.drop === null)).toBe(true);
  });
});

describe("issue #58: an injured best drop and the IL", () => {
  const morant = roster[3]!.name;
  const out: R[] = [{ name: morant, injury: "OUT" }, ...roster.filter((_, i) => i !== 3)];
  const il = { il_slots: 1, il_eligible_statuses: ["OUT"] };
  test("an open IL slot: he moves to IL instead of being dropped, and nothing is lost for the season", () => {
    const d = go(out, {}, il);
    const m = d.streaming!.moves[0]!;
    expect(m).toMatchObject({ drop: null, il: morant });
    expect(m.drop_cost).toBeUndefined();
    expect(d.streaming!.il_full).toBeUndefined();
    expect(card(d)).toContain(`move ${morant} to IL`);
  });
  test("IL full: the note says so, on the card too", () => {
    const d = go([...out, { name: nm(rank[60]!), status: "IL" }], {}, il);
    expect(d.streaming!.moves[0]!.il).toBeUndefined();
    expect(d.streaming!.il_full).toBe("IL full (1 of 1): move one back or drop a bench player.");
    expect(card(d)).toContain("IL full (1 of 1): move one back or drop a bench player.");
  });
  test("no IL settings: no IL move and no note", () => {
    const d = go(out, {});
    expect(d.streaming!.moves.every((m) => m.il === undefined)).toBe(true);
    expect(d.streaming!.il_full).toBeUndefined();
  });
});

describe("issue #58: what a drop costs for the rest of the season", () => {
  // A good player forced out for a weak streamer: a real cost.
  const good = rank.slice(13, 26).map((i) => ({ name: nm(i) }));
  const victim = good[0]!.name;
  const bench = rank.slice(-40).map((i) => ({ name: nm(i) }));
  test("one-win league: points of week win chance a week, beside the move", () => {
    const d = go(good, { candidates: bench, droppable: [victim] });
    const m = d.streaming!.moves[0]!;
    expect(m.drop).toBe(victim);
    expect(m.drop_cost!.week_win_points).toBeLessThan(0);
    expect(m.drop_cost!.delta_categories).toBeUndefined();
    expect(m.drop_cost!.text).toMatch(/^−\d+% win chance\/wk rest of season$/);
  });
  test("the card shows the cost beside the move", () => {
    const d = go(roster, {});
    const m = d.streaming!.moves[0]!;
    expect(m.delta_points).toBeGreaterThan(0);
    // The streamer here is better for the season than the player dropped: a gain, shown as a signed tag (issue #65).
    expect(m.drop_cost!.week_win_points).toBeGreaterThanOrEqual(1);
    expect(m.drop_cost!.text).toMatch(/^\+\d+% win chance\/wk rest of season$/);
    expect(card(d)).toContain(`<small class="fa-cost">${m.drop_cost!.text}</small>`);
    expect(card(d)).not.toContain("costs nothing");
  });
  test("each-category league: categories a week", () => {
    const d = go(good, { candidates: bench, droppable: [victim] }, { format: "h2h_each_category" });
    const m = d.streaming!.moves[0]!;
    expect(m.drop_cost!.delta_categories!).toBeLessThan(0);
    expect(m.drop_cost!.text).toMatch(/^−\d+\.\d cat\/wk rest of season$/);
  });
  test("the text", () => {
    // Issue #65: a short signed tag, only when real (0.1 categories or 1 point a week), never "costs nothing".
    expect(dropCostText({ week_win_points: -2.14 })).toBe("−2% win chance/wk rest of season");
    expect(dropCostText({ week_win_points: 2.6 })).toBe("+3% win chance/wk rest of season");
    expect(dropCostText({ week_win_points: -0.9 })).toBe("");
    expect(dropCostText({ week_win_points: -3, delta_categories: -0.24 })).toBe("−0.2 cat/wk rest of season");
    expect(dropCostText({ week_win_points: -3, delta_categories: 0.2 })).toBe("+0.2 cat/wk rest of season");
    expect(dropCostText({ week_win_points: 1, delta_categories: 0.09 })).toBe("");
  });
});

describe("issue #58: every format", () => {
  const formats: [string, object, object?][] = [
    ["one win", {}],
    ["each category", { format: "h2h_each_category" }],
    ["custom categories", { categories: ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO", "DD"] }],
    ["points", { format: "points", scoring: { PTS: 1, REB: 1.2, AST: 1.5, STL: 3, BLK: 3, TO: -1 } }],
    ["two-week period", { matchup_periods: [{ start: day(0), end: day(13) }] }],
  ];
  for (const [name, lg] of formats) {
    test(`${name}: the star is kept, keep holds, and the move carries its season cost`, () => {
      const r = [{ name: star }, ...roster.slice(1)];
      const keep = roster[1]!.name;
      const d = (analyzeLeague({ league: { ...league, ...lg }, roster: r, as_of: day(0), matchup: { week_start: day(0), weeks: 400, lineup_slots: 10, opponent, daily: { stream: { candidates: weak, adds_left: 1, keep: [keep] } } } } as never, snapshot) as ReturnType<typeof analyze>).matchup!.daily!;
      const moves = d.streaming!.moves;
      expect(moves.length).toBeGreaterThan(0);
      expect(moves.every((m) => m.drop !== star && m.drop !== keep)).toBe(true);
      expect(d.streaming!.never_dropped).toEqual(expect.arrayContaining([star, keep]));
      expect(moves.filter((m) => m.drop).every((m) => typeof m.drop_cost?.text === "string")).toBe(true);
    });
  }
});

describe("the season check: a drop that costs more over the rest of the season than it gains this week is left out", () => {
  const p = "Kevin Porter Jr.";
  const others = roster.filter((q) => q.name !== p).map((q) => q.name);
  test("the fixture: one week after this matchup", () => {
    expect(roster.some((q) => q.name === p)).toBe(true);
    expect(weeksAfter(snapshot, day(6))).toBe(1);
  });
  test("forced with droppable (no check), the move gains less this week than it costs after", () => {
    const m = go(roster, { candidates: weak, droppable: [p] }).streaming!.moves.find((x) => x.drop === p)!;
    expect(m).toBeDefined();
    expect(costsMoreThanItGains(m.drop_cost, m.delta_points, 1)).toBe(true);
  }, 60000);
  test("by the rules, he is not dropped and is listed as left out on the season check", () => {
    const s = go(roster, { candidates: weak, keep: others }).streaming!;
    expect(s.moves.every((x) => x.drop !== p)).toBe(true);
    expect(s.season_cost_blocked).toContain(p);
  }, 60000);
  test("the comparison", () => {
    const c = (pts: number, cats?: number) => ({ week_win_points: pts, ...(cats !== undefined ? { delta_categories: cats } : {}), text: "" });
    expect(costsMoreThanItGains(c(-2), 10, 4)).toBe(false); // 8 over the season < 10 this week
    expect(costsMoreThanItGains(c(-3), 10, 4)).toBe(true); // 12 > 10
    expect(costsMoreThanItGains(c(2), 1, 10)).toBe(false); // a season gain
    expect(costsMoreThanItGains(c(-9, -0.1), 0.5, 6)).toBe(true); // each-category: 0.6 categories > 0.5
    expect(costsMoreThanItGains(c(-9), 1, 0)).toBe(false); // weeks unknown: off
    expect(costsMoreThanItGains(undefined, 1, 10)).toBe(false);
  });
});
