import { describe, expect, test } from "bun:test";
import { analyze, analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import { day, EARLY, LATE, mine, other, ref, snapshot as base, starters, teamOf, fixture } from "./daily-moves.fixture";

/**
 * Issue #39: trades are scored over the rest of the regular season (the day-by-day schedule), with the next weeks beside them.
 * Schedule: 8 weeks. In weeks 1-2 early teams play 4 games and late teams 2; in weeks 3-8 it is the other way round. Trading an
 * early-team player for a similar late-team one hurts the next two weeks and helps the season.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const proxy = (a: (typeof fixture)[number]["averages"]) => a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk + 1.5 * a.fg3m - 1.5 * a.turnovers;
const late = fixture.map((_, i) => i).filter((i) => LATE.includes(teamOf(i))).sort((a, b) => proxy(fixture[b]!.averages) - proxy(fixture[a]!.averages));
const target = late[18]!; // a late-team player of about a starter's level, not on either roster
const W = 1200;
const league = { teams: 14, roster_spots: 13 };
// Issue #225: a trade counts from the week after as_of, so as_of is the Sunday before week 1.
const run = (lg: AnalyzeInput["league"], trade: AnalyzeInput["trade"], snap = snapshot) => (analyzeLeague({ league: lg, roster: mine.map(ref), trade, as_of: day(-1) } as AnalyzeInput, snap) as ReturnType<typeof analyze>).trade!;
const one = { weeks: W, lineup_slots: 10, give: [ref(starters[0]!)], get: [ref(target)], other_roster: [...other.map(ref), ref(target)] };

describe("trades over the rest of the season (#39)", () => {
  test("the headline covers every week left in the schedule; the next weeks are beside it and equal the old near-term number", () => {
    const o = run(league, one);
    expect(o.horizon).toBe("rest_of_season");
    expect(o.weeks_used.length).toBe(8);
    expect(o.next_weeks!.weeks_used.length).toBe(2);
    const near = run(league, { ...one, horizon: "weeks" });
    expect(near.horizon).toBe("next_weeks");
    expect(near.next_weeks).toBeUndefined();
    expect(o.next_weeks!.you).toEqual(near.you);
    expect(o.next_weeks!.other_team).toEqual(near.other_team!);
    expect(o.assumptions.join(" ")).toContain("of the NBA regular season left from the next week");
  });
  test("a trade that hurts the next two weeks but helps the season says so in both numbers", () => {
    const o = run(league, one);
    expect(o.next_weeks!.you!.delta_points).toBeLessThan(0);
    expect(o.you!.delta_points).toBeGreaterThan(0);
  });
  test("search ranks offers on the season and gives each one's next weeks", () => {
    const o = run(league, { weeks: W, lineup_slots: 10, search: true, top: 3, other_roster: other.map(ref) });
    expect(o.horizon).toBe("rest_of_season");
    expect(o.offers!.length).toBeGreaterThan(0);
    for (const x of o.offers!) { expect(x.next_weeks).toBeDefined(); expect(x.you.delta_points).toBeGreaterThan(0); }
    const d = o.offers!.map((x) => x.you.delta_points);
    expect(d).toEqual([...d].sort((a, b) => b - a));
  }, 60000);
  test("daily-lock, custom-category and points leagues get the season headline too", () => {
    for (const extra of [{ lineup_lock: "daily" as const }, { categories: ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO", "DD"] }, { scoring: { PTS: 1, REB: 1.2, AST: 1.5, STL: 3, BLK: 3, TO: -1 } }]) {
      const o = run({ ...league, ...extra }, one);
      expect(o.horizon).toBe("rest_of_season");
      expect(o.weeks_used.length).toBe(8);
      expect(o.next_weeks!.you).toBeDefined();
      if ("lineup_lock" in extra) expect(o.assumptions.join(" ")).toContain("no fixed starter/bench line");
    }
  }, 60000);
  test("without a day-by-day schedule the trade is scored over the next weeks and says so", () => {
    const weeks = [{ start: "2026-11-23", games: { E1: 3, E2: 3, E3: 3, L1: 4, L2: 4, L3: 4 } }];
    const o = run(league, one, { ...snapshot, schedule: { source: "test", weeks } });
    expect(o.horizon).toBe("next_weeks");
    expect(o.next_weeks).toBeUndefined();
    expect(o.assumptions.join(" ")).toContain("no day-by-day schedule to the end of the season");
  });
  test("waivers keep the near-term horizon", () => {
    const w = analyze({ league, roster: mine.map(ref), waiver: { weeks: 300, lineup_slots: 10, candidates: [ref(target)] } }, snapshot).waiver!;
    expect(w.weeks_used.length).toBe(2);
  });
});
