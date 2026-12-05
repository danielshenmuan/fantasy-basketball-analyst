import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput, WaiverOutput } from "../src/analyze";
import { streamingSpot, STREAM_SPOT } from "../src/pool";
import { evaluateTrade, type Entry, type MoveEnv } from "../src/moves";
import { weeklyTotals } from "../src/matchup";
import type { SeasonAverages } from "../src/types";
import { day, EARLY, LATE, earlyBench, free, mine, other, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/** Issue #72: an open roster spot is valued as the average of the top 5 free agents with 1.33 times their games. */
const avg = (o: Partial<SeasonAverages>): SeasonAverages => ({ pts: 10, reb: 4, ast: 2, stl: 1, blk: 0.5, fg3m: 1, fg_pct: 0.45, ft_pct: 0.8, turnovers: 1, fga: 10, fta: 2, fgm: 4.5, ftm: 1.6, ...o });
const e = (id: number, value: number, o: Partial<SeasonAverages> = {}): Entry => ({ id, name: `p${id}`, averages: avg(o), team: "AAA", value });

describe("the open-spot value", () => {
  test("average of the best 5 by value, times 1.33; shooting from made and attempted", () => {
    const fas = [e(1, 5, { pts: 20, fgm: 6, fga: 10 }), e(2, 4, { pts: 10, fgm: 4, fga: 10 }), e(3, 3), e(4, 2), e(5, 1), e(6, 0, { pts: 99 })];
    const like = e(9, -1, { pts: 1 });
    like.team = "ZZZ";
    const s = streamingSpot(fas, like);
    expect(STREAM_SPOT).toEqual({ players: 5, games: 1.33 });
    expect(s.averages.pts).toBeCloseTo(((20 + 10 + 10 + 10 + 10) / 5) * 1.33, 10);
    expect(s.averages.fga).toBeCloseTo(10 * 1.33, 10);
    expect(s.averages.fg_pct).toBeCloseTo((6 + 4 + 4.5 * 3) / 50, 10);
    expect(s.team).toBe("ZZZ");
    expect(s.value).toBeCloseTo(3, 10);
    expect(streamingSpot([], like)).toBe(like);
  });
});

const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const daily = { teams: 14, roster_spots: 13, lineup_lock: "daily" as const };
const run = (trade: AnalyzeInput["trade"]) => (analyzeLeague({ league: daily, roster: mine.map(ref), trade } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
const T = { weeks: 1500, lineup_slots: 10, horizon: "weeks" as const, other_roster: [...other.map(ref), ref(lateBench[3]!)] };

describe("open roster spots in trades (#72)", () => {
  // Your early-team bench player never gets a counted slot: giving him away only opens a spot.
  const core = run({ ...T, give: [ref(starters[9]!)], get: [ref(lateBench[3]!)] });
  const twoForOne = run({ ...T, give: [ref(starters[9]!), ref(earlyBench[2]!)], get: [ref(lateBench[3]!)] });
  test("a 2-for-1 where the side getting 1 gains only through the open spot", () => {
    expect(twoForOne.you!.roster_rule).toEqual({ dropped: [], filled: 1 });
    expect(twoForOne.you!.delta_points).toBeGreaterThan(core.you!.delta_points + 1);
    expect(twoForOne.card!.notes).toContain("Open roster spot: valued as a streaming spot.");
    expect(twoForOne.assumptions.join(" ")).toContain("valued as a streaming spot");
  }, 60000);
  test("a 1-for-1 is unchanged: no open spot, no line", () => {
    expect(core.you!.roster_rule).toBeUndefined();
    expect(core.card!.notes).not.toContain("Open roster spot: valued as a streaming spot.");
    // At the model level: a full roster's 1-for-1 scores the same whatever an open spot is worth; a 2-for-1 does not.
    const opp = weeklyTotals(Array.from({ length: 10 }, () => ({ averages: avg({ pts: 12 }), games: 3.4, value: 1 })), 10);
    const env = (filler: Entry): MoveEnv => ({ slots: 10, simWeeks: 2000, seed: 3, replacement: filler, weeks: [{ start: "2026-11-23", gamesFor: () => 3.4, opponents: [opp] }] });
    const low = e(100, -2, { pts: 4 }), high = streamingSpot([e(101, 1, { pts: 14 }), e(102, 1, { pts: 13 }), e(103, 1, { pts: 12 }), e(104, 1, { pts: 12 }), e(105, 1, { pts: 11 })], low);
    const roster = Array.from({ length: 10 }, (_, i) => e(200 + i, 10 - i));
    const get = e(300, 9.5, { pts: 11 });
    expect(evaluateTrade(roster, [roster[0]!], [get], env(high))).toEqual(evaluateTrade(roster, [roster[0]!], [get], env(low)));
    expect(evaluateTrade(roster, [roster[0]!, roster[9]!], [get], env(high)).delta).toBeGreaterThan(evaluateTrade(roster, [roster[0]!, roster[9]!], [get], env(low)).delta);
  }, 60000);
});

describe("open roster spots in the waiver (#72)", () => {
  // `roster_spots` is the non-IL count (starters plus bench). Two players on IL, 12 active against 13 spots: one real open spot.
  const ilP = [lateBench[0]!, lateBench[1]!].map((i) => ({ name: ref(i).name, status: "IL" as const, injury: "OUT" }));
  const lg = { teams: 12, roster_spots: 13, format: "h2h_each_category" as const, lineup_lock: "daily" as const, il_slots: 2, il_eligible_statuses: ["OUT"] };
  const waiver = (roster: { name: string; status?: "IL"; injury?: string }[]) =>
    (analyzeLeague({ league: lg, roster, as_of: day(0), waiver: { candidates: free.map(ref), horizon_weeks: 2, weeks: 300, lineup_slots: 10, top: 20 } } as never, snapshot) as { waiver: WaiverOutput }).waiver;
  test("one truly empty spot is filled at the top-5 free-agent average, and real pickups still rank", () => {
    const w = waiver([...mine.slice(0, 12).map(ref), ...ilP]);
    expect(w.open_spots).toBe(1);
    expect(w.assumptions.join(" ")).toContain("An open roster spot is valued at the average of the top 5 free agents.");
    expect(w.assumptions.join(" ")).not.toContain("Roster spots may include IL slots");
    expect(w.moves.length).toBeGreaterThan(0);
    expect(w.moves[0]!.delta_categories!).toBeGreaterThan(0);
  }, 120000);
  test("the #71 shape, 13 active and 2 IL against 13 spots, has no open spot; 15 spots for the same roster draws the warning", () => {
    const full = waiver([...mine.map(ref), ...ilP]);
    expect(full.open_spots).toBe(0);
    expect(full.assumptions.join(" ")).not.toContain("Roster spots may include IL slots");
    const counted = (analyzeLeague({ league: { ...lg, roster_spots: 15 }, roster: [...mine.map(ref), ...ilP], as_of: day(0), waiver: { candidates: free.map(ref), weeks: 300, lineup_slots: 10 } } as never, snapshot) as { waiver: WaiverOutput }).waiver;
    expect(counted.assumptions).toContain("WARNING: Roster spots may include IL slots: open spots may be wrong.");
  }, 120000);
  test("the waiver spot is the plain top-5 average: no 1.33", () => {
    const fas = [1, 2, 3, 4, 5].map((i) => e(400 + i, i, { pts: 10 + i }));
    expect(streamingSpot(fas, fas[0]!, 1).averages.pts).toBeCloseTo(13, 10);
  });
});
