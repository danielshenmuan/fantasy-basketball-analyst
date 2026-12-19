import { shortDate } from "../src/availability";
import { describe, expect, test } from "bun:test";
import { analyzeLeague, buildTradeCard, renderTradeCard, CATEGORIES, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { searchExplain, NEAR_MISS_POINTS } from "../src/analyze";
import { addDays, nextMonday, OUT_A_MONTH_DAYS } from "../src/availability";
import { renderOutlookCard } from "../src/card-outlook";
import { day, EARLY, LATE, mine, other, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/** Issue #52: horizon text, why a search list is short, and OUT players with no return date in trades and the outlook. */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const AS_OF = "2026-11-25";
const league = { teams: 14, roster_spots: 13 };
const run = (trade: AnalyzeInput["trade"], roster = mine.map(ref)) =>
  (analyzeLeague({ league, as_of: AS_OF, roster, trade } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
const getP = lateBench[3]!;
const one = { weeks: 800, lineup_slots: 10, give: [ref(starters[0]!)], get: [ref(getP)], other_roster: [...other.map(ref), ref(getP)] };
const out = (i: number, extra: Record<string, string> = {}) => ({ ...ref(i), injury: "OUT", ...extra });

describe("#52 horizon text", () => {
  test("rest of season: one line names both horizons, no 'Averaged over' line", () => {
    const o = run(one);
    expect(o.horizon).toBe("rest_of_season");
    const a = o.assumptions.join("\n");
    expect(a).not.toContain("Averaged over");
    const line = o.assumptions.find((x) => x.startsWith("Two horizons"))!;
    // Issue #225: per week, from the week after as_of.
    expect(line).toContain(`per week over the rest of the regular season (${o.weeks_used.length} matchup(s), ${shortDate(o.horizon_span!.start)} to ${shortDate(o.horizon_span!.end)})`);
    expect(line).toContain(`\`next_weeks\` covers the next ${o.next_weeks!.weeks_used.length} week(s) starting ${o.next_weeks!.weeks_used[0]}`);
  });
  test("next weeks only: the 'Averaged over' line stays as it was", () => {
    const o = run({ ...one, horizon: "weeks" });
    expect(o.horizon).toBe("next_weeks");
    expect(o.assumptions.some((x) => x.startsWith(`Averaged over ${o.weeks_used.length} week(s) starting ${o.weeks_used[0]}`))).toBe(true);
    expect(o.assumptions.some((x) => x.startsWith("Two horizons"))).toBe(false);
  });
});

describe("#52 short search list", () => {
  const search = { weeks: 800, lineup_slots: 10, search: true, other_roster: other.map(ref) };
  const small = run({ ...search, top: 2 });
  const big = run({ ...search, top: 200 });
  test("explain counts the swaps scored (every pair of the two rosters) and says why fewer than top came back", () => {
    expect(big.explain).toStartWith(`${mine.length * other.length} one-for-one swaps were scored`);
    expect(big.offers!.length).toBeLessThan(200);
    expect(big.explain).toContain(big.offers!.length === 0 ? "So no trade with this team helps both sides right now." : `listed, not the 200 asked for.`);
    expect(big.explain).toMatch(/raise your week win chance; .*(only )?\d+ leaves? the other team at least as well off/);
  });
  test("a full list says so", () => {
    if (small.offers!.length === 2) expect(small.explain).toEndWith("The best 2 are listed.");
  });
  test("asking for more never changes the offers found or their order", () => {
    expect(big.offers!.slice(0, small.offers!.length).map((x) => [x.give, x.get])).toEqual(small.offers!.map((x) => [x.give, x.get]));
  });
  test("near-misses help you, cost the other team a little, and are kept apart from the offers", () => {
    const nm = big.near_misses ?? [];
    for (const x of nm) {
      expect(x.you.delta_points).toBeGreaterThan(0);
      expect(x.other_team.delta_points).toBeLessThan(0);
      expect(x.other_team.delta_points).toBeGreaterThanOrEqual(-NEAR_MISS_POINTS - 0.05);
      expect(big.offers!.some((o) => o.give === x.give && o.get === x.get)).toBe(false);
    }
    expect(nm.length).toBeLessThanOrEqual(3);
    if (nm.length) {
      expect(big.explain).toContain("`near_misses`");
      expect(big.assumptions.join(" ")).toContain("Near-misses");
    }
    // The card lists the offers only.
    expect(big.card!.offers!.map((x) => `${x.give}|${x.get}`)).toEqual(big.offers!.slice(0, 5).map((x) => `${x.give}|${x.get}`));
  });
  test("searchExplain wording", () => {
    const s = { pairs: 169, slotBlocked: 0, helpYou: 41, helpBoth: 1, rescored: 1, held: 1, nearMisses: [] };
    expect(searchExplain(s, 1, 5)).toBe("169 one-for-one swaps were scored. 41 raise your week win chance; only 1 of those leaves the other team at least as well off. So 1 offer is listed, not the 5 asked for.");
    expect(searchExplain({ ...s, helpYou: 0, helpBoth: 0, rescored: 0, held: 0, slotBlocked: 12 }, 0, 5))
      .toBe("169 one-for-one swaps were scored (12 left out because a required lineup slot would be empty). None raises your week win chance. So no trade with this team helps both sides right now.");
    expect(searchExplain({ ...s, helpBoth: 3, rescored: 3, held: 2 }, 2, 5)).toContain("A closer check with more simulated weeks keeps 2 of the best 3.");
  });
});

describe("#52 OUT with no return date: trade", () => {
  const healthy = run(one);
  const injured = run({ ...one, get: [out(getP)], other_roster: [...other.map(ref), out(getP)] });
  test("scored both ways: back next week (the headline) and out a month (beside it), dates stated", () => {
    const od = injured.out_no_date!;
    expect(od.players).toEqual([ref(getP).name]);
    expect(od.back_next_week).toBe(nextMonday(AS_OF));
    expect(od.back_next_week).toBe("2026-11-30");
    expect(od.out_a_month).toBe(addDays(AS_OF, OUT_A_MONTH_DAYS));
    const a = od.if_out_a_month!;
    // He gives you less if he is out longer.
    expect(a.you.after_week_win_pct).toBeLessThanOrEqual(injured.you!.after_week_win_pct);
    expect(a.you.delta_points).toBeLessThan(injured.you!.delta_points);
    expect(a.you.before_week_win_pct).toBe(injured.you!.before_week_win_pct);
    expect(a.other_team).toBeDefined();
    expect(a.next_weeks!.you).toBeDefined();
    expect(injured.assumptions.join(" ")).toContain(`${ref(getP).name} is tagged OUT with no return date. The headline numbers assume him back next week (2026-11-30)`);
    expect(injured.injury_notes.length).toBe(1); // listed on the other roster and in get: noted once
  });
  test("the card shows both numbers compactly, the assumption beside the headline", () => {
    const c = injured.card!;
    expect(c.out_a_month).toEqual({
      players: [ref(getP).name], back_next_week: "2026-11-30", return_date: injured.out_no_date!.out_a_month,
      delta_points: injured.out_no_date!.if_out_a_month!.you.delta_points,
      before_pct: injured.out_no_date!.if_out_a_month!.you.before_week_win_pct, after_pct: injured.out_no_date!.if_out_a_month!.you.after_week_win_pct,
    });
    const html = renderTradeCard(c);
    expect(html).toContain(`per week, ${shortDate(injured.horizon_span!.start)} - ${shortDate(injured.horizon_span!.end)}, ${ref(getP).name} back Nov 30:`);
    expect(html).toContain(`Per week, ${shortDate(injured.horizon_span!.start)} - ${shortDate(injured.horizon_span!.end)}, out a month (back Dec 23)`);
  });
  test("a return date in the request replaces both: no out_no_date", () => {
    const dated = run({ ...one, get: [out(getP, { return_date: "2026-12-14" })], other_roster: [...other.map(ref), out(getP, { return_date: "2026-12-14" })] });
    expect(dated.out_no_date).toBeUndefined();
    expect(dated.card!.out_a_month).toBeUndefined();
    expect(dated.you!.delta_points).not.toBe(injured.you!.delta_points);
  });
  test("no OUT tag: no out_no_date, nothing else on the card", () => {
    expect(healthy.out_no_date).toBeUndefined();
    expect(healthy.card!.out_a_month).toBeUndefined();
  });
  test("a player you give keeps his injury for the other team", () => {
    const roster = mine.map((i) => (i === starters[0] ? out(i) : ref(i)));
    const given = run({ ...one, give: [ref(starters[0]!)] }, roster);
    expect(given.out_no_date!.players).toEqual([ref(starters[0]!).name]);
    // The other team gains less from him than from the healthy player, and less still if he is out a month.
    expect(given.other_team!.delta_points).toBeLessThan(healthy.other_team!.delta_points);
    expect(given.out_no_date!.if_out_a_month!.other_team!.delta_points).toBeLessThan(given.other_team!.delta_points);
  });
  // Every offer that holds up is listed (top 200), so the OUT player's offers are among them.
  const search = { weeks: 800, lineup_slots: 10, search: true, top: 200, other_roster: other.map(ref) };
  const target = run(search).offers![0]!.get;
  const idx = other.find((i) => ref(i).name === target)!;
  const s = run({ ...search, other_roster: other.map((i) => (i === idx ? out(i) : ref(i))) });
  test("search: an offer that moves an OUT player carries its out-a-month numbers", () => {
    const moved = s.offers!.filter((x) => x.get === target || x.give === target);
    for (const x of s.offers!) expect(Boolean(x.if_out_a_month)).toBe(x.get === target);
    expect(moved.length).toBeGreaterThan(0);
    {
      expect(s.out_no_date).toEqual({ players: [target], back_next_week: "2026-11-30", out_a_month: addDays(AS_OF, OUT_A_MONTH_DAYS) });
      for (const x of moved) expect(x.if_out_a_month!.you.delta_points).toBeLessThanOrEqual(x.you.delta_points);
      const card = s.card!.offers!.filter((x) => x.get === target);
      for (const c of card) expect(c.out_month_delta_points).toBeDefined();
      if (card.length) expect(s.card!.notes.some((n) => n.startsWith(`${target}: OUT with no return date.`))).toBe(true);
      if (card.length) expect(renderTradeCard(s.card!)).toContain("out a month");
      // The card, with such an offer among its five: the out-a-month change beside the offer, the assumption as a note.
      const c = buildTradeCard({ ...s, offers: [moved[0]!] }, { categoryOrder: [...CATEGORIES], points: false, daily: false, nearWeeks: 2 });
      expect(c.offers![0]!.out_month_delta_points).toBe(moved[0]!.if_out_a_month!.you.delta_points);
      expect(c.notes).toContain(`${target}: OUT with no return date. Offers assume back Nov 30; "out a month" is back Dec 23.`);
      expect(renderTradeCard(c)).toContain(" · out a month ");
    }
  });
});

describe("#52 OUT with no return date: outlook", () => {
  const star = starters[0]!;
  const remaining = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"].map((week_start) => ({ week_start }));
  const outlook = (roster: AnalyzeInput["roster"]) => analyzeLeague({
    league, as_of: AS_OF, roster, seed: 1,
    outlook: { record: { wins: 4, losses: 4 }, remaining, playoffs: { teams: 4, first_week: "2027-01-11" }, standings: Array.from({ length: 13 }, (_, i) => ({ team: `T${i}`, wins: 4, losses: 4 })), weeks: 300, runs: 1500 },
  } as AnalyzeInput, snapshot).outlook!;
  const healthy = outlook(mine.map(ref));
  const injured = outlook(mine.map((i) => (i === star ? out(i) : ref(i))));
  test("back next week is counted from today, so later weeks have him back (not out every week)", () => {
    const last = (o: typeof healthy) => o.per_week[o.per_week.length - 1]!.win_pct;
    expect(last(injured)).toBe(last(healthy));
  });
  test("played out both ways, the assumption stated next to the number", () => {
    const od = injured.out_no_date!;
    expect(od.players).toEqual([ref(star).name]);
    expect(od.back_next_week).toBe("2026-11-30");
    expect(od.out_a_month).toBe("2026-12-23");
    expect(od.if_out_a_month.expected_final_wins).toBeLessThan(injured.expected_final_wins);
    expect(od.if_out_a_month.playoffs_make_pct).toBeDefined();
    expect(injured.assumptions[0]).toContain(`${ref(star).name} is tagged OUT with no return date. The numbers above assume him back next week (2026-11-30)`);
    const c = injured.card!.out_a_month!;
    expect(c.projected_wins).toBe(od.if_out_a_month.expected_final_wins);
    expect(renderOutlookCard(injured.card!)).toContain(`${ref(star).name}: OUT, no return date. Assumes back Nov 30. Out a month (back Dec 23): playoffs`);
  });
  test("no OUT tag, or a return date given: no out_no_date", () => {
    expect(healthy.out_no_date).toBeUndefined();
    const dated = outlook(mine.map((i) => (i === star ? out(i, { return_date: "2026-12-14" }) : ref(i))));
    expect(dated.out_no_date).toBeUndefined();
    expect(dated.expected_final_wins).toBeLessThan(healthy.expected_final_wins);
  });
});
