import { shortDate } from "../src/availability";
import { describe, expect, test } from "bun:test";
import { analyzeLeague, buildTradeCard, renderTradeCard, CATEGORIES, type AnalyzeInput, type Snapshot, type TradeCard } from "../src";
import type { TradeOutput } from "../src/analyze";
import { day, EARLY, LATE, mine, other, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/** The trade card reads the trade output and recomputes nothing: every number on it is a number the output already holds. */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const W = 1000;
const league = { teams: 14, roster_spots: 13 };
const run = (lg: AnalyzeInput["league"], trade: AnalyzeInput["trade"], roster = mine.map(ref)) =>
  (analyzeLeague({ league: lg, roster, trade } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
const one = { weeks: W, lineup_slots: 10, give: [ref(starters[0]!)], get: [ref(lateBench[3]!)], other_roster: [...other.map(ref), ref(lateBench[3]!)] };
const FOOTER = ["simulat", "snapshot", "generated", "seed", "source", "measured", "fantasy value"];

describe("trade card: nine categories", () => {
  const o = run(league, one);
  const c = o.card!;
  test("header: you give / you get, format pill, no roster-size line in a weekly league", () => {
    expect(c.kind).toBe("trade");
    expect(c.mode).toBe("evaluate");
    expect(c.header).toEqual({ format: "9 categories", give: [ref(starters[0]!).name], get: [ref(lateBench[3]!).name], against: "Against typical opponents (league rosters not read)" });
  });
  test("headline is the rest-of-season change with before and after; the next weeks beside it", () => {
    expect(o.horizon).toBe("rest_of_season");
    expect(c.headline).toEqual({ label: `per week, ${shortDate(o.horizon_span!.start)} - ${shortDate(o.horizon_span!.end)}`, delta_points: o.you!.delta_points, before_pct: o.you!.before_week_win_pct, after_pct: o.you!.after_week_win_pct });
    const n = o.next_weeks!.you!;
    expect(c.next).toEqual({ label: "next 2 weeks", delta_points: n.delta_points, before_pct: n.before_week_win_pct, after_pct: n.after_week_win_pct });
    expect(c.other_team).toEqual({ delta_points: o.other_team!.delta_points });
  });
  test("one row per category, in the league's order, the output's own change and its sign as tone", () => {
    expect(c.categories!.map((r) => r.name)).toEqual([...CATEGORIES]);
    for (const r of c.categories!) {
      expect(r.delta_points).toBe(o.you!.categories_delta_points![r.name]!);
      expect(r.tone).toBe(r.delta_points > 0 ? "win" : r.delta_points < 0 ? "loss" : "even");
    }
    expect(c.expected_points).toBeUndefined();
    expect(c.punt).toBeUndefined();
  });
  test("no method notes and no Fantasy Value, in the object or the HTML", () => {
    const all = (JSON.stringify(c) + renderTradeCard(c)).toLowerCase();
    for (const w of FOOTER) expect(all).not.toContain(w);
    // The only note this trade can carry is the veto-risk note (issue #50), a warning on how the deal looks.
    expect(c.notes).toEqual(o.veto_note ? [o.veto_note.text] : []);
  });
  test("the near-term mode has no beside number and labels the headline with its weeks", () => {
    const n = run(league, { ...one, horizon: "weeks" }).card!;
    expect(n.headline!.label).toBe("next 2 weeks");
    expect(n.next).toBeUndefined();
  });
});

describe("trade card: daily-lock league and the roster-size rule", () => {
  const daily = { ...league, lineup_lock: "daily" as const };
  test("an even trade: daily headline numbers, pill says daily lineups, no roster-size line", () => {
    const o = run(daily, one);
    expect(o.card!.header.format).toBe("9 categories, daily lineups");
    expect(o.card!.header.roster_rule).toBeUndefined();
    expect(o.card!.headline!.delta_points).toBe(o.you!.delta_points);
  });
  test("giving two for one: the open spot is valued as a streaming spot, and the card says so", () => {
    const o = run(daily, { ...one, give: [ref(starters[0]!), ref(starters[1]!)] });
    expect(o.you!.roster_rule).toEqual({ dropped: [], filled: 1 });
    expect(o.card!.notes).toContain("Open roster spot: valued as a streaming spot.");
    expect(o.card!.header.give).toHaveLength(2);
  });
  test("getting two for one: the lowest-valued player past the roster spots is dropped, by name", () => {
    const o = run(daily, { ...one, get: [ref(lateBench[3]!), ref(lateBench[4]!)], other_roster: [...other.map(ref), ref(lateBench[3]!), ref(lateBench[4]!)] });
    const dropped = o.you!.roster_rule!.dropped;
    expect(dropped).toHaveLength(1);
    // The other team gives two from a roster already past its spots, so nothing changes for them.
    expect(o.other_team!.roster_rule).toBeUndefined();
    expect(o.card!.header.roster_rule).toBe(`Roster: you drop ${dropped[0]}.`);
  });
  test("a weekly league reports no roster-size rule", () => {
    const o = run(league, { ...one, give: [ref(starters[0]!), ref(starters[1]!)] });
    expect(o.you!.roster_rule).toBeUndefined();
  });
});

describe("trade card: points league", () => {
  const o = run({ ...league, scoring: { PTS: 1, REB: 1.2, AST: 1.5, STL: 3, BLK: 3, TO: -1 } }, one);
  const c = o.card!;
  test("expected week points change instead of category rows; the margin against the same typical teams moves with it", () => {
    expect(c.header.format).toBe("points");
    expect(c.categories).toBeUndefined();
    expect(c.expected_points).toEqual({ you_delta: o.you!.expected_week_points_delta!, margin_delta: o.you!.expected_week_points_delta! });
    expect(renderTradeCard(c)).toContain("Expected week points");
  });
});

describe("trade card: a stated punt", () => {
  const o = run(league, { ...one, punt: ["FT%", "TO"] });
  // Issue #120: the stated punt leads; the overall number sits beside it.
  test("punt fit is the headline, the overall number beside it", () => {
    const p = o.you!.punt_fit!;
    expect(o.card!.headline).toMatchObject({ delta_points: p.delta_points, before_pct: p.before_week_win_pct, after_pct: p.after_week_win_pct, basis: "punt", overall: { delta_points: o.you!.delta_points } });
    expect(o.card!.punt).toBeUndefined();
    expect(o.card!.punt_basis).toEqual({ punted: ["FT%", "TO"] });
    const html = renderTradeCard(o.card!);
    expect(html).toContain("Week win chance, your punt (no FT%, TO)");
    expect(html).toContain("Overall, every category");
  });
  test("no punt on the card unless one was stated", () => {
    expect(run(league, one).card!.punt).toBeUndefined();
  });
});

describe("trade card: offer search", () => {
  const o = run(league, { weeks: W, lineup_slots: 10, search: true, top: 8, other_roster: other.map(ref) });
  const c = o.card!;
  test("the search found offers to show", () => expect(o.offers!.length).toBeGreaterThan(0));
  test("at most five offers, in the engine's order, each with its rest-of-season and next-weeks change", () => {
    expect(c.mode).toBe("search");
    expect(c.offers!.length).toBe(Math.min(5, o.offers!.length));
    c.offers!.forEach((x, i) => {
      const e = o.offers![i]!;
      // Issue #106: an offer that lowers the other team's carries their change.
      expect(x).toEqual({ give: e.give, get: e.get, delta_points: e.you.delta_points, next_delta_points: e.next_weeks!.you.delta_points, ...(e.other_team.delta_points < 0 ? { other_delta_points: e.other_team.delta_points } : {}) });
    });
    expect(c.offer_labels).toEqual({ headline: `per week, ${shortDate(o.horizon_span!.start)} - ${shortDate(o.horizon_span!.end)}`, next: "next 2 weeks" });
  }, 60000);
  test("rendered as a compact list", () => {
    const html = renderTradeCard(c);
    expect(html).toContain("You give → you get");
    const list = html.slice(html.indexOf('<div class="fa-offers"'), html.indexOf('<ul class="fa-notes">') >= 0 ? html.indexOf('<ul class="fa-notes">') : undefined);
    expect((list.match(/ → /g) ?? []).length).toBe(c.offers!.length + 1); // the rows and the column header
  });
});

describe("renderTradeCard", () => {
  const card: TradeCard = {
    kind: "trade", mode: "evaluate",
    header: { format: "9 categories", give: ["A <b>"], get: ["B & C"], roster_rule: "Roster: you drop X." },
    headline: { label: "rest of season", delta_points: -3.5, before_pct: 52, after_pct: 48 },
    categories: [{ name: "PTS", delta_points: 4, tone: "win" }, { name: "REB", delta_points: -10, tone: "loss" }],
    notes: ["A note."],
  };
  const html = renderTradeCard(card);
  test("signed numbers, a true minus sign, before → after", () => {
    expect(html).toContain("−3.5 points");
    expect(html).toContain("52% → 48%");
    expect(html).toContain(">+4%<");
  });
  test("bars diverge from the centre: gains to the right, losses to the left, scaled to the largest change", () => {
    expect(html).toContain('class="fa-fill fa-win" style="left:50%;width:20.0%"');
    expect(html).toContain('class="fa-fill fa-loss" style="right:50%;width:50.0%"');
  });
  test("escapes names; CSS variables only, no gradients or shadows, two weights", () => {
    expect(html).toContain("A &lt;b&gt;");
    expect(html).toContain("B &amp; C");
    expect(html).not.toMatch(/gradient|shadow/);
    const weights = new Set([...html.matchAll(/font-weight:(\d+)/g)].map((m) => m[1]));
    expect([...weights].sort()).toEqual(["400", "500"]);
  });
  test("buildTradeCard keeps the left-out names as notes", () => {
    // Issue #113: an unknown give or get name stops the trade (issue113 test); one on the other team's roster is a note.
    const o = run(league, { ...one, other_roster: [...one.other_roster, { name: "Nobody Atall" }] });
    expect(o.card!.notes.some((n) => n.includes("Nobody Atall"))).toBe(true);
    expect(buildTradeCard(o, { categoryOrder: [...CATEGORIES], points: false, daily: false, nearWeeks: 2 }).notes).toEqual(o.veto_note ? [o.veto_note.text] : []);
  });
});
