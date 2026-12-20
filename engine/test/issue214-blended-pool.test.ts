import { describe, expect, test } from "bun:test";
import { blendPoolNote, buildPool, FALLBACK, WINDOW_RANK, type CandidateList } from "../src/pool";

/**
 * Issue #214 (Daniel's decision, Dec 18): waiver candidates are chosen from a blend of season, 30, 14 and 7-day stats, not from
 * last-7-day lists alone. The lists are read over several windows and the merged players are ordered by each one's blended value.
 */
const P = (name: string) => ({ name });
// A one-week wonder tops every 7-day list; a steady player is on the 30-day and season lists only, lower down.
const lists: CandidateList[] = [
  { by: "PTS", window: "last7", players: [P("Hot Week"), P("Bench A"), P("Bench B")] },
  { by: "PTS", window: "last30", players: [P("Bench A"), P("Steady Guy"), P("Hot Week")] },
  { by: "PTS", window: "season", players: [P("Bench B"), P("Steady Guy")] },
];
const value: Record<string, number> = { "Hot Week": 1, "Bench A": 0.5, "Bench B": 0.2, "Steady Guy": 3 };

describe("issue #214: the pool is ordered by blended value", () => {
  test("the steady player enters first and the hot week no longer leads", () => {
    const { candidates, info } = buildPool(lists, { value: (c) => value[c.name], cap: 2 });
    expect(candidates.map((c) => c.name)).toEqual(["Steady Guy", "Hot Week"]);
    expect(info.ranked_by).toBe("blended_value");
    expect(info.windows).toEqual(["last7", "last30", "season"]);
    expect(info.unique).toBe(4);
    expect(info.dropped.over_cap).toBe(2);
  });
  test("without a value the old list order holds (round by round)", () => {
    const { candidates, info } = buildPool(lists, { cap: 2 });
    expect(candidates.map((c) => c.name)).toEqual(["Hot Week", "Bench A"]);
    expect(info.ranked_by).toBe("list_rank");
  });
  test("players asked about by name stay first; players missing from the data file go last", () => {
    const withAsked: CandidateList[] = [...lists, { by: "asked by the user", asked: true, players: [P("Bench B")] }, { by: "PTS", window: "season", players: [P("Unknown")] }];
    const { candidates } = buildPool(withAsked, { value: (c) => value[c.name] });
    expect(candidates.map((c) => c.name)).toEqual(["Bench B", "Steady Guy", "Hot Week", "Bench A", "Unknown"]);
  });
  test("the note names the windows read", () => {
    expect(blendPoolNote(["last7", "last30", "season"])).toContain("sorted over the last 7 days, last 30 days and season (one list per window)");
    expect(blendPoolNote(["last30"])).toContain("sorted over the last 30 days, merged");
    expect(blendPoolNote([])).toContain("Candidates come from the free-agent lists sent, merged");
    expect(blendPoolNote(["last7"])).toContain("last 7 days, last 14, last 30, this season, last season and two seasons ago");
  });
});

describe("issue #246: the 30-day and season windows are read with Yahoo's rank list alone", () => {
  const names = (pre: string, n: number) => Array.from({ length: n }, (_, i) => P(`${pre} ${i + 1}`));
  const fast: CandidateList[] = [
    { by: "PTS", window: "last7", players: names("Week", 25) },
    { by: "yahoo_rank", window: "last7", players: names("WeekRank", 25) },
    { by: "yahoo_rank", window: "last30", players: names("Month", 25) },
    { by: "yahoo_rank", window: "season", players: names("Season", 25) },
  ];
  test("a rank list that is its window's only list gives all its players; the 7-day rank list keeps the fallback share", () => {
    const { info, candidates } = buildPool(fast, { value: () => 1, cap: 500 });
    expect(info.read).toBe(15 + FALLBACK + WINDOW_RANK * 2);
    expect(candidates.filter((c) => c.name.startsWith("Month ")).length).toBe(WINDOW_RANK);
    expect(candidates.filter((c) => c.name.startsWith("Season ")).length).toBe(WINDOW_RANK);
    expect(candidates.filter((c) => c.name.startsWith("WeekRank ")).length).toBe(FALLBACK);
    expect(info.windows).toEqual(["last7", "last30", "season"]);
    expect(info.rank_only_windows).toEqual(["last30", "season"]);
  });
  test("lists read over one window alone are unchanged: the rank list keeps the fallback share", () => {
    const one: CandidateList[] = [{ by: "yahoo_rank", window: "last30", players: names("Month", 25) }];
    const { info } = buildPool(one, { value: () => 1 });
    expect(info.read).toBe(FALLBACK);
    expect(info.rank_only_windows).toBeUndefined();
  });
  test("every sort over every window (the old read) marks no window rank-only", () => {
    expect(buildPool(lists, { value: (c) => value[c.name] }).info.rank_only_windows).toBeUndefined();
  });
  test("the note says which windows were read by Yahoo's rank alone", () => {
    expect(blendPoolNote(["last7", "last30", "season"], ["last30", "season"])).toContain("Candidates come from the free-agent lists sorted over the last 7 days, plus Yahoo's rank list over the last 30 days and season, merged");
    expect(blendPoolNote(["last7", "last30", "season"], [])).toContain("sorted over the last 7 days, last 30 days and season (one list per window)");
  });
});
