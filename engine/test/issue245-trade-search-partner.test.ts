import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput } from "../src";
import { searchExplain, type TradeOutput } from "../src/analyze";
import { searchTrades, type Entry, type MoveEnv, type SearchStats } from "../src/moves";
import { weeklyTotals } from "../src/matchup";
import type { SeasonAverages } from "../src/types";
import { day, fixture, mine, other, ref, snapshot, starters, lateBench } from "./daily-moves.fixture";

/**
 * Issue #245: trade search found no offers on live leagues once trades were judged against the real teams (#226). In a week you
 * meet the trade partner, the partner "after the trade" was read with its injured-list players back, while the partner "before"
 * (the league's rosters) counts them for nothing. So the partner looked stronger after any trade, every swap looked worse at
 * full length, and none held. The search's screen also skipped those weeks, so it disagreed with the full re-score.
 */
const proxy = (a: (typeof fixture)[number]["averages"]) => a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk + 1.5 * a.fg3m - 1.5 * a.turnovers;
const used = new Set([...mine, ...other]);
const star = fixture.map((_, i) => i).filter((i) => !used.has(i)).sort((a, b) => proxy(fixture[b]!.averages) - proxy(fixture[a]!.averages))[0]!;
const injured = { ...ref(star), status: "IL", injury: "OUT" };
const get = lateBench[3]!;
const partnerRoster = [...other.map(ref), ref(get), injured];
const both = (o: string) => [{ week_start: day(0), opponent: o }, { week_start: day(7), opponent: o }];
const run = (t: object) => (analyzeLeague({ league: { teams: 4, roster_spots: 13 }, roster: mine.map(ref), as_of: day(-1),
  trade: { weeks: 600, lineup_slots: 10, horizon: "weeks", other_roster: partnerRoster, ...t } } as unknown as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;

describe("issue #245: the trade partner after a trade is read like the league's rosters", () => {
  test("a partner with a player on an injured-list slot: your weeks against them after the trade match facing that roster", () => {
    const give = [ref(starters[0]!)], getRef = [ref(get)];
    const partner = { team: "Partner", partner: true, roster: partnerRoster };
    const p = run({ give, get: getRef, league_rosters: [partner], schedule: both("Partner") });
    // "After": the partner's roster after the trade, as the league page would show it (the injured player still on his IL slot).
    const after = [...other.map(ref), ref(starters[0]!), injured];
    const a = run({ give, get: getRef, league_rosters: [partner, { team: "After", roster: after }], schedule: both("After") });
    // Only "after" compares: before the trade you face the partner's roster in one run and "After" in the other.
    expect(p.you!.after_week_win_pct).toBe(a.you!.after_week_win_pct);
  }, 120000);
});

describe("issue #245: the search's explanation in plain words", () => {
  const s: SearchStats = { pairs: 156, slotBlocked: 0, helpYou: 105, tooSmall: 14, minGain: 0.02, helpBoth: 0, costThem: 4, rescored: 4, held: 0, nearMisses: [] };
  test("no swap leaves them as well off, some cost them a little: says so without 'every one lowers ..., and 4 lower it'", () => {
    const e = searchExplain(s, 0, 5, true);
    expect(e).toContain("Of the other 91, none leaves the other team at least as well off, but 4 cost them a little, less than they gain you (at most 0.05 categories a week), so they are offers too.");
    expect(e).toContain("A closer check with more simulated weeks keeps 0 of the best 4.");
    expect(e).toContain("So no one-for-one swap with this team helps both sides right now.");
    expect(e).not.toContain("every one lowers");
  });
  test("some leave them as well off and some cost them a little", () => {
    expect(searchExplain({ ...s, helpBoth: 3, costThem: 9, rescored: 10, held: 3 }, 3, 5, true))
      .toContain("Of the other 91, 3 leave the other team at least as well off, and 9 more cost them a little, less than they gain you");
  });
  test("every swap leaves them worse off", () => {
    expect(searchExplain({ ...s, tooSmall: 0, costThem: 0, rescored: 0, held: 0 }, 0, 5)).toContain("105 raise your week win chance; every one leaves the other team worse off.");
  });
});

describe("issue #245: the search screens your side with the same weeks as its full re-score", () => {
  const avg = (o: Partial<SeasonAverages> = {}): SeasonAverages => ({
    pts: 15, reb: 5, ast: 3, stl: 1, blk: 0.5, fg3m: 1.5, fg_pct: 0.46, ft_pct: 0.8, turnovers: 2, fga: 11, fta: 3, fgm: 5.06, ftm: 2.4, ...o,
  });
  let id = 1;
  const entry = (name: string, o: Partial<SeasonAverages> = {}, value = 0): Entry => ({ id: id++, name, averages: avg(o), team: "AAA", value });
  const lineup = (n: number, o: Partial<SeasonAverages> = {}, tag = "p"): Entry[] => Array.from({ length: n }, (_, i) => entry(`${tag}${i}`, o, 10 - i));
  const week = (o: Partial<SeasonAverages>) => ({ start: "2026-11-23", gamesFor: () => 3.4,
    opponents: [weeklyTotals(lineup(10, o, "o").map((p) => ({ averages: p.averages, games: 3.4, value: p.value })), 10)] });
  const env: MoveEnv = { slots: 10, simWeeks: 3000, seed: 3, replacement: entry("repl", { pts: 8, reb: 3, ast: 1.5 }), weeks: [week({ pts: 16, reb: 5.5 })] };
  const mine = [...lineup(9), entry("guard", { pts: 10, reb: 2, ast: 4 }, -1)];
  const theirs = [...lineup(8, {}, "t"), entry("star", { pts: 32, reb: 12, ast: 10, fg3m: 4, stl: 2, blk: 2 }, 24), entry("wing", { pts: 9, reb: 3, ast: 2 }, -2)];
  test("weeks after the trade that no swap can win are seen by the screen too: nothing is passed on to fail at full length", () => {
    // After any trade you meet a far stronger team: every swap loses. The screen used to score your side against the weeks before
    // the trade, pass the best on, and the full re-score then dropped them all ("0 of 10 still do").
    const hopeless: MoveEnv = { ...env, weeks: [week({ pts: 40, reb: 20, ast: 15, stl: 4, blk: 4, fg3m: 6, fg_pct: 0.6, ft_pct: 0.95, turnovers: 0.5 })] };
    const stats = {} as SearchStats;
    const offers = searchTrades(mine, theirs, env, { top: 5, stats, afterEnv: () => hopeless });
    expect(offers.length).toBe(0);
    expect(stats.helpYou).toBe(0);
    expect(stats.rescored).toBe(0);
  });
});
