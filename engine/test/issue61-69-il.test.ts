import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { day, EARLY, LATE, mine, nm, other, ref, snapshot as base, starters, lateBench, fixture } from "./daily-moves.fixture";

/**
 * Issue #61: players marked IL come back on their return date in the outlook and in trades (they were left out of every week),
 * an IL player with no date is scored both ways (#52), and one out for the season stays out.
 * Issue #69: a give / get entry inherits the injury and status the rosters give for him.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const AS_OF = "2026-11-25";
const league = { teams: 14, roster_spots: 13 };
// A strong player on nobody's roster, to sit on the injured list.
const used = new Set([...mine, ...other, ...lateBench]);
const proxy = (i: number) => { const a = fixture[i]!.averages; return a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk; };
const star = fixture.map((_, i) => i).filter((i) => !used.has(i)).sort((a, b) => proxy(b) - proxy(a))[0]!;
const il = (extra: Record<string, string> = {}) => ({ name: nm(star), status: "IL" as const, injury: "OUT", ...extra });

describe("#61 outlook: IL players come back", () => {
  const remaining = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"].map((week_start) => ({ week_start }));
  const outlook = (roster: AnalyzeInput["roster"]) => analyzeLeague({
    league, as_of: AS_OF, roster, seed: 1,
    outlook: { record: { wins: 4, losses: 4 }, remaining, playoffs: { teams: 4, first_week: "2027-01-11" }, standings: Array.from({ length: 13 }, (_, i) => ({ team: `T${i}`, wins: 4, losses: 4 })), weeks: 300, runs: 1500 },
  } as AnalyzeInput, snapshot).outlook!;
  const season = outlook([...mine.map(ref), il({ injury: "Out for season" })]);
  const dated = outlook([...mine.map(ref), il({ return_date: "2026-12-21" })]);
  const noDate = outlook([...mine.map(ref), il()]);
  const without = outlook(mine.map(ref));
  test("an IL player with a return date changes the weeks from that date on, and only those", () => {
    const w = (o: typeof dated, s: string) => o.per_week.find((x) => x.week_start === s)!.win_pct;
    for (const s of ["2026-11-30", "2026-12-07", "2026-12-14"]) expect(w(dated, s)).toBe(w(season, s));
    for (const s of ["2026-12-21", "2026-12-28", "2027-01-04"]) expect(w(dated, s)).toBeGreaterThan(w(season, s));
    expect(dated.expected_final_wins).toBeGreaterThan(season.expected_final_wins);
    expect(dated.back_from_il).toEqual([{ name: nm(star), date: "2026-12-21", source: "given" }]);
    expect(dated.assumptions[0]).toStartWith(`Back from IL: ${nm(star)} Dec 21 (your dates).`);
    expect(dated.card!.notes[0]).toBe(`Back from IL: ${nm(star)} Dec 21 (your dates).`);
  });
  test("out for the season stays out: the same as leaving him off", () => {
    expect(season.per_week.map((x) => x.win_pct)).toEqual(without.per_week.map((x) => x.win_pct));
    expect(season.out_for_season).toEqual([nm(star)]);
    expect(season.back_from_il).toBeUndefined();
  });
  test("an IL player with no date gives two numbers: back next week and out a month", () => {
    const od = noDate.out_no_date!;
    expect(od.players).toEqual([nm(star)]);
    expect(od.if_out_a_month.expected_final_wins).toBeLessThan(noDate.expected_final_wins);
    expect(noDate.expected_final_wins).toBeGreaterThan(season.expected_final_wins);
    expect(noDate.back_from_il).toEqual([{ name: nm(star), date: "2026-11-30", source: "assumed" }]);
  });
});

describe("#61 trades: IL players count from their return", () => {
  const getP = lateBench[3]!;
  const trade = { weeks: 600, lineup_slots: 10, give: [ref(starters[9]!)], get: [ref(getP)], other_roster: [...other.map(ref), ref(getP)] };
  const run = (roster: AnalyzeInput["roster"], t: AnalyzeInput["trade"] = trade, lg: AnalyzeInput["league"] = league) =>
    (analyzeLeague({ league: lg, as_of: AS_OF, roster, trade: t } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
  test("rest of season: your IL player back on his date raises the roster's score; out for the season does not", () => {
    const back = run([...mine.map(ref), il({ return_date: "2026-12-14" })]);
    const out = run([...mine.map(ref), il({ injury: "Out for season" })]);
    const none = run(mine.map(ref));
    expect(out.you!.before_week_win_pct).toBe(none.you!.before_week_win_pct);
    expect(back.you!.before_week_win_pct).toBeGreaterThan(out.you!.before_week_win_pct);
  }, 60000);
  test("trading away an IL player with no date is scored both ways", () => {
    const o = run([...mine.map(ref), il()], { ...trade, give: [{ name: nm(star) }] });
    expect(o.out_no_date!.players).toEqual([nm(star)]);
    expect(o.out_no_date!.if_out_a_month!.you.delta_points).toBeGreaterThan(o.you!.delta_points);
  }, 60000);
});

describe("#69 give / get inherit from the rosters", () => {
  const getP = lateBench[3]!;
  const theirs = (extra: Record<string, string>) => [...other.map(ref), { ...ref(getP), ...extra }];
  const run = (t: AnalyzeInput["trade"], lg: AnalyzeInput["league"] = league, roster: AnalyzeInput["roster"] = mine.map(ref)) =>
    (analyzeLeague({ league: lg, as_of: AS_OF, roster, trade: t } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
  const t = { weeks: 600, lineup_slots: 10, give: [ref(starters[9]!)] };
  test("OUT only on other_roster gives the same result as OUT on get", () => {
    const onRoster = run({ ...t, get: [ref(getP)], other_roster: theirs({ injury: "OUT", status: "IL" }) });
    const onGet = run({ ...t, get: [{ ...ref(getP), injury: "OUT", status: "IL" }], other_roster: theirs({ injury: "OUT", status: "IL" }) });
    expect(onRoster.you).toEqual(onGet.you);
    expect(onRoster.other_team).toEqual(onGet.other_team);
    expect(onRoster.out_no_date).toEqual(onGet.out_no_date);
    expect(onRoster.out_no_date!.players).toEqual([nm(getP)]);
    const healthy = run({ ...t, get: [ref(getP)], other_roster: theirs({}) });
    expect(onRoster.next_weeks!.you!.delta_points).toBeLessThan(healthy.next_weeks!.you!.delta_points);
  }, 60000);
  test("a received OUT player when your IL is full: flagged, and in a daily league your lowest-valued player is left off", () => {
    const daily = { ...league, lineup_lock: "daily" as const, il_eligible_statuses: ["OUT"] };
    const roster = [...mine.map(ref), il({ injury: "Out for season" })];
    const two = { ...t, give: [ref(starters[9]!)], get: [ref(getP), ref(other[12]!)], other_roster: theirs({ injury: "OUT" }) };
    const full = run(two, { ...daily, il_slots: 1 }, roster);
    const room = run(two, { ...daily, il_slots: 2 }, roster);
    expect(full.il_full).toEqual({ you: [nm(getP)] });
    expect(full.assumptions[0]).toStartWith(`IL full: you'd need to free a spot for ${nm(getP)}.`);
    expect(full.you!.roster_rule?.dropped.length).toBe(1);
    expect(room.il_full).toBeUndefined();
    expect(room.you!.roster_rule?.dropped ?? []).toEqual([]);
  }, 60000);
});
