import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type PlayerSeason, type Snapshot } from "../src";
import { buildOutlookCard, renderOutlookCard } from "../src/card-outlook";
import { runOutlook, type OutlookInput, type WeekWin } from "../src/outlook";

const weeks = (n: number) => Array.from({ length: n }, (_, i) => ({ week_start: new Date(Date.UTC(2026, 10, 23 + 7 * i)).toISOString().slice(0, 10) }));
const others = (n: number) => Array.from({ length: n }, (_, i) => ({ team: `T${i}`, wins: 4 + (i % 3), losses: 4 - (i % 3) }));
const roster = [{ name: "a" }];
const base = (over: Partial<OutlookInput> = {}): OutlookInput => ({
  record: { wins: 5, losses: 3 }, remaining: weeks(6), playoffs: { teams: 6, first_week: "2027-02-01" },
  standings: others(11), runs: 1500, ...over,
});
/** Win chance by week: a strong, a weak and an even week, repeating. More players: a better roster. */
const ww: WeekWin = (w, r) => {
  const i = weeks(6).findIndex((x) => x.week_start === w);
  const v = [0.72, 0.3, 0.5][(i < 0 ? 0 : i) % 3]! + (r.length > 1 ? 0.1 : 0);
  return { win: v, tie: 0, source: "schedule" };
};

describe("outlook card", () => {
  const inp = base();
  const out = runOutlook(inp, roster, ww);
  const card = buildOutlookCard(out, inp, { teamName: "Pick and Roll Call", format: "9 categories" });

  test("header: team, format, record and current place", () => {
    expect(card.header).toEqual({ team: "Pick and Roll Call", format: "9 categories", record: "5–3", standing: "tied 4th of 12" });
  });
  test("every number is the engine's", () => {
    expect(card.projected_wins).toBe(out.expected_final_wins);
    expect(card.playoffs!.make_pct).toBe(out.playoffs!.make_pct);
    expect(card.playoffs!.title_pct).toBe(out.playoffs!.title_pct);
    expect(card.playoffs!.bye_pct).toBe(out.playoffs!.bye_pct); // 6 of a bracket of 8: two byes
    expect(card.weeks.map((w) => w.win_pct)).toEqual(out.per_week.map((w) => w.win_pct));
  });
  test("one seed bar per playoff seed, then the chance of missing", () => {
    const s = card.playoffs!.seeds;
    expect(s.map((x) => x.label)).toEqual(["1st", "2nd", "3rd", "4th", "5th", "6th", "Missed"]);
    expect(s.slice(0, 6).map((x) => x.pct)).toEqual(out.playoffs!.seed_pct.slice(0, 6));
    expect(s[6]!.pct).toBeCloseTo(100 - out.playoffs!.make_pct, 0);
  });
  test("weeks are shaded by the win chance: 60% or more green, 40% or less red, gray between", () => {
    expect(card.weeks.map((w) => w.tone)).toEqual(["win", "loss", "even", "win", "loss", "even"]);
  });
  test("no notes on a final schedule: the coin flips stay in the JSON assumptions, no method notes or footer (#53)", () => {
    expect(card.notes).toEqual([]);
    expect(out.assumptions.join(" ")).toMatch(/coin flips/);
    const html = renderOutlookCard(card);
    for (const bad of [/simulat/i, /runs?\b/i, /snapshot/i, /source/i, /fantasy value/i, /seed \d/i, /linear-gradient/, /box-shadow/]) expect(html).not.toMatch(bad);
  });
  test("renders one self-contained fragment with only theme variables for color", () => {
    const html = renderOutlookCard(card);
    expect(html.startsWith('<div class="fa-card"><style>')).toBe(true);
    expect(html).not.toContain("<script");
    expect(html).toContain("Chance to make the playoffs");
    expect(html).toContain(`${out.playoffs!.make_pct}%`);
    expect(html).toContain("Projected wins");
    expect(html).toContain("Bye ");
    expect(html).toContain("Title ");
    expect(html.match(/class="fa-wk /g)!.length).toBe(6);
    // Only the outlook's own font weights: 400 and 500.
    expect([...html.matchAll(/font-weight:(\d+)/g)].map((m) => m[1]).every((w) => w === "400" || w === "500")).toBe(true);
    expect(html).not.toContain("With the move");
  });
  test("opponents' names come from the request; weeks without a roster read are marked typical", () => {
    const named = { ...inp, remaining: inp.remaining.map((w, i) => (i === 0 ? { ...w, opponent_name: "Splash <Zone>", opponent: [{ name: "x" }] } : w)) };
    const o = runOutlook(named, roster, ww);
    const c = buildOutlookCard(o, named, { format: "points" });
    expect(c.header.team).toBe("Your team");
    expect(c.weeks[0]).toMatchObject({ opponent: "Splash <Zone>", typical: false });
    expect(c.weeks[1]).toMatchObject({ opponent: "Typical team", typical: true });
    const html = renderOutlookCard(c);
    expect(html).toContain("Splash &lt;Zone&gt;");
    expect(html).toContain("in italics: a typical team");
  });
  test("a move: before → after with the engine's deltas", () => {
    const mi = base({ move: { add: { name: "b" } } });
    const o = runOutlook(mi, roster, ww);
    const c = buildOutlookCard(o, mi, { format: "9 categories" });
    expect(c.move).toEqual({
      label: "add b",
      wins: { before: o.expected_final_wins, after: o.move!.expected_final_wins, delta: o.move!.delta_wins },
      playoff: { before: o.playoffs!.make_pct, after: o.move!.playoffs_make_pct!, delta: o.move!.delta_playoff_points! },
      title: { before: o.playoffs!.title_pct, after: o.move!.title_pct!, delta: o.move!.delta_title_points! },
    });
    const html = renderOutlookCard(c);
    expect(html).toContain("With the move: add b");
    expect(html).toContain(`${o.playoffs!.make_pct}% → ${o.move!.playoffs_make_pct}%`);
    expect(html).toContain("fa-up");
  });
  test("no byes when the field fills the bracket", () => {
    const i8 = base({ playoffs: { teams: 8, first_week: "2027-02-01" } });
    const c = buildOutlookCard(runOutlook(i8, roster, ww), i8, { format: "9 categories" });
    expect(c.playoffs!.bye_pct).toBeUndefined();
    expect(renderOutlookCard(c)).not.toContain("Bye ");
  });
  test("without standings: projected wins lead, no playoff numbers, no coin-flip note", () => {
    const i = base({ standings: undefined });
    const c = buildOutlookCard(runOutlook(i, roster, ww), i, { format: "9 categories" });
    expect(c.playoffs).toBeUndefined();
    expect(c.header.standing).toBeUndefined();
    expect(c.notes).toEqual([]);
    const html = renderOutlookCard(c);
    expect(html).toContain("Projected wins");
    expect(html).not.toContain("playoffs");
  });
  test("current place uses today's tiebreak values when both are known", () => {
    const i = base({ record: { wins: 5, losses: 3, tiebreak_value: 50 }, standings: [{ team: "A", wins: 6, losses: 2 }, { team: "B", wins: 5, losses: 3, tiebreak_value: 40 }, { team: "C", wins: 5, losses: 3, tiebreak_value: 60 }] , playoffs: { teams: 2, first_week: "2027-02-01" } });
    expect(buildOutlookCard(runOutlook(i, roster, ww), i, { format: "9 categories" }).header.standing).toBe("3rd of 4");
  });
  test("a schedule with TBD games says so", () => {
    const tbd: WeekWin = (w, r) => ({ ...ww(w, r, undefined, 1), incomplete: true });
    const c = buildOutlookCard(runOutlook(inp, roster, tbd), inp, { format: "9 categories" });
    expect(c.notes[0]).toBe("Some games still TBD: game counts may be low.");
  });
});

describe("outlook card through the analyzer", () => {
  const fixture = fx.players as unknown as PlayerSeason[];
  const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
  const snapshot: Snapshot = {
    version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
    players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: p.averages }] })),
    schedule: { source: "t", weeks: [{ start: "2026-11-23", games: Object.fromEntries(TEAMS.map((t) => [t, 3])) }, { start: "2026-11-30", games: Object.fromEntries(TEAMS.map((t) => [t, 4])) }, { start: "2026-12-07", games: Object.fromEntries(TEAMS.map((t) => [t, 3])) }] },
  };
  const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
  const roster = rank.slice(0, 12).map((i) => ({ name: fixture[i]!.name }));
  test("outlook.card is built; a two-week period is one box with both weeks' dates", () => {
    const o = analyzeLeague({
      league: { teams: 12, roster_spots: 13, matchup_periods: [{ start: "2026-11-30", end: "2026-12-13" }] }, roster, team_name: "Pick and Roll Call",
      outlook: {
        record: { wins: 4, losses: 3 }, weeks: 200, runs: 600,
        remaining: [{ week_start: "2026-11-23", opponent_name: "Glass Cleaners" }, { week_start: "2026-11-30" }, { week_start: "2026-12-07" }],
        playoffs: { teams: 4, first_week: "2026-12-21" },
        standings: Array.from({ length: 11 }, (_, i) => ({ team: `T${i}`, wins: 3 + (i % 3), losses: 4 - (i % 3) })),
      },
    }, snapshot).outlook!;
    const c = o.card!;
    expect(c.header.team).toBe("Pick and Roll Call");
    expect(c.header.format).toBe("9 categories");
    expect(c.weeks.map((w) => [w.start, w.end, w.opponent])).toEqual([["2026-11-23", "2026-11-29", "Glass Cleaners"], ["2026-11-30", "2026-12-13", "Typical team"]]);
    expect(renderOutlookCard(c)).toContain("Nov 30–Dec 13");
  });
});
