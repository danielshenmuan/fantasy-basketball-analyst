import { describe, expect, test } from "bun:test";
import { analyze, analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import { withScheduleDays } from "../src/analyze";
import { scheduleWeeks } from "../src/snapshot";
import { day, EARLY, LATE, mine, other, ref, snapshot as base, starters } from "./daily-moves.fixture";

/**
 * Issue #66: `schedule_days` in a request adds to the data file's schedule (it replaced it, which cut a rest-of-season trade to
 * the days sent). The file here has the whole season to mid-April; the request sends only the first two weeks.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 140; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const twoWeeks = Object.fromEntries(Object.entries(days).filter(([d]) => d <= day(13)));
const league = { teams: 14, roster_spots: 13 };
const trade = { weeks: 400, lineup_slots: 10, give: [ref(starters[0]!)], get: [ref(other[3]!)], other_roster: other.map(ref) };
// Issue #225: a trade counts from the week after as_of, so as_of is the Sunday before the first week.
const run = (input: Partial<AnalyzeInput>, snap = snapshot) => (analyzeLeague({ league, roster: mine.map(ref), trade, as_of: day(-1), ...input } as AnalyzeInput, snap) as ReturnType<typeof analyze>).trade!;

describe("schedule_days adds to the data file's schedule (#66)", () => {
  test("the request's days replace the file's only over the dates they cover", () => {
    const given = { [day(0)]: ["XXX"], [day(1)]: [] };
    const s = withScheduleDays({ schedule_days: given } as unknown as AnalyzeInput, snapshot).schedule!.days!;
    expect(s[day(0)]).toEqual(["XXX"]);
    expect(s[day(1)]).toEqual([]);
    expect(s[day(2)]).toEqual(days[day(2)]!);
    expect(Object.keys(s).length).toBe(Object.keys(days).length);
  });
  test("a rest-of-season trade with schedule_days for 2 weeks only is still scored through the end of the schedule", () => {
    const whole = run({});
    const sent = run({ schedule_days: twoWeeks });
    expect(whole.weeks_used.length).toBe(20);
    expect(sent.weeks_used).toEqual(whole.weeks_used);
    expect(sent.you!.delta_points).toBe(whole.you!.delta_points);
    expect(sent.next_weeks!.weeks_used.length).toBe(2);
    expect(sent.assumptions.join(" ")).not.toContain("Only ");
  }, 60000);
  test("a schedule that stops before the season does is flagged, and the headline is never shorter than next_weeks", () => {
    // The file has a weekly table for two weeks and no day-by-day schedule; the request sends the first week's days.
    const games = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 3]));
    const bare: Snapshot = { ...snapshot, schedule: { source: "test", weeks: [{ start: day(0), games }, { start: day(7), games }] } };
    const o = run({ schedule_days: Object.fromEntries(Object.entries(twoWeeks).filter(([d]) => d <= day(6))) }, bare);
    expect(o.assumptions[0]).toBe("WARNING: Only 2 of 20 weeks scored: schedule missing after Dec 6.");
    expect(o.horizon).toBe("next_weeks");
    expect(o.weeks_used.length).toBe(2);
  }, 60000);
  test("the weekly table is followed by weeks counted from the day-by-day schedule after it (outlook weeks past the table)", () => {
    const games = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 9]));
    const w = scheduleWeeks({ ...snapshot, schedule: { source: "test", weeks: [{ start: day(0), games }], days } });
    expect(w.length).toBe(20);
    expect(w[0]!.games).toEqual(games);
    expect(w[1]!.start).toBe(day(7));
    expect(w[1]!.games[EARLY[0]!]).toBe(3);
  });
});
