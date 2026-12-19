import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput } from "../src";
import type { TradeOutput } from "../src/analyze";
import { day, fixture, mine, other, ref, snapshot, starters, lateBench } from "./daily-moves.fixture";

/**
 * Issue #226: with the league's rosters a trade is judged against the real teams: your side against the opponent on your
 * remaining schedule each week (else the average of the other teams), the other team's against every team but theirs.
 * Fixture: two schedule weeks from Mon Nov 23; as_of is the Sunday before, so both weeks count.
 */
const proxy = (a: (typeof fixture)[number]["averages"]) => a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk + 1.5 * a.fg3m - 1.5 * a.turnovers;
const used = new Set([...mine, ...other]);
const free = fixture.map((_, i) => i).filter((i) => !used.has(i)).sort((a, b) => proxy(fixture[b]!.averages) - proxy(fixture[a]!.averages));
const strong = free.slice(0, 13), weak = free.slice(150, 163);
const rosters = [
  { team: "Partner", partner: true, roster: other.map(ref) },
  { team: "Strong", roster: strong.map(ref) },
  { team: "Weak", roster: weak.map(ref) },
];
const trade = { weeks: 600, lineup_slots: 10, horizon: "weeks" as const, give: [ref(starters[0]!)], get: [ref(lateBench[3]!)], other_roster: [...other.map(ref), ref(lateBench[3]!)] };
const run = (t: object) => (analyzeLeague({ league: { teams: 4, roster_spots: 13 }, roster: mine.map(ref), as_of: day(-1), trade: { ...trade, ...t } } as unknown as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
const both = (o: string) => [{ week_start: day(0), opponent: o }, { week_start: day(7), opponent: o }];

describe("issue #226: trades against the league's real teams", () => {
  test("with the remaining schedule: your real opponent each week, said on the card and in the assumptions", () => {
    const t = run({ league_rosters: rosters, schedule: [{ week_start: day(0), opponent: "Strong" }, { week_start: day(7), opponent: "Weak" }] });
    expect(t.opponents).toBe("schedule");
    expect(t.card!.header.against).toBe("Against your real opponent each week (league schedule)");
    const a = t.assumptions.join(" ");
    expect(a).toContain("your real opponent each week from your league's schedule (2 of 2 week(s))");
    expect(a).not.toContain("typical opponents");
  }, 120000);

  test("a strong scheduled opponent gives a lower win chance than a weak one", () => {
    const s = run({ league_rosters: rosters, schedule: both("Strong") }), w = run({ league_rosters: rosters, schedule: both("Weak") });
    expect(s.you!.before_week_win_pct).toBeLessThan(w.you!.before_week_win_pct);
  }, 120000);

  test("without a schedule: the average of the league's other teams", () => {
    const t = run({ league_rosters: rosters });
    expect(t.opponents).toBe("league_average");
    expect(t.card!.header.against).toBe("Against your league's other teams (average)");
    expect(t.assumptions.join(" ")).toContain("against the average of the league's other 3 teams");
  }, 120000);

  test("facing the trade partner: the weeks after the trade see their new roster", () => {
    // Every week against the partner. "Before" and "After" are copies of the partner's roster before and after the trade, not in
    // the trade, so they keep it: your side before the trade matches facing "Before", after it matches facing "After".
    const partner = { team: "Partner", partner: true, roster: trade.other_roster };
    const p = run({ league_rosters: [partner], schedule: both("Partner") });
    const b = run({ league_rosters: [partner, { team: "Before", roster: trade.other_roster }], schedule: both("Before") });
    const a = run({ league_rosters: [partner, { team: "After", roster: [...other.map(ref), ref(starters[0]!)] }], schedule: both("After") });
    expect(p.opponents).toBe("schedule");
    expect(p.you!.before_week_win_pct).toBe(b.you!.before_week_win_pct);
    expect(p.you!.after_week_win_pct).toBe(a.you!.after_week_win_pct);
    expect(p.assumptions.join(" ")).toContain("in a week you face the trade partner, they have their roster after the trade");
  }, 120000);

  test("daily lineups: the daily line names the real opponents, never typical ones", () => {
    const t = (analyzeLeague({ league: { teams: 4, roster_spots: 13, lineup_lock: "daily" }, roster: mine.map(ref), as_of: day(-1), trade: { ...trade, league_rosters: rosters, schedule: both("Strong") } } as unknown as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
    const a = t.assumptions.join(" ");
    expect(a).toContain("The opponents' rosters are fielded the same way");
    expect(a.toLowerCase()).not.toContain("typical opponents");
  }, 120000);

  test("a schedule that names an unknown team stops with a plain error", () => {
    expect(() => run({ league_rosters: rosters, schedule: both("Nobody") })).toThrow('trade.schedule names "Nobody"');
  });

  test("without league rosters: typical opponents, and the card says so", () => {
    const t = run({});
    expect(t.opponents).toBe("typical");
    expect(t.card!.header.against).toBe("Against typical opponents (league rosters not read)");
  }, 120000);
});
