import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import { renderOutlookCard } from "../src/card-outlook";
import { day, EARLY, LATE, mine, nm, other, ref, snapshot as base, starters, lateBench, fixture } from "./daily-moves.fixture";

/**
 * Issue #77: a received player tagged OUT with no return date is its own scenario on the move (`move.if_out_a_month`); your own
 * OUT players stay in `out_no_date`, and the move's out-a-month line keeps them as in the headline.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 112; i++) days[day(i)] = i % 7 === 6 ? [] : [...(i % 2 ? EARLY : LATE)];
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const used = new Set([...mine, ...other, ...lateBench]);
const proxy = (i: number) => { const a = fixture[i]!.averages; return a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk; };
const free = fixture.map((_, i) => i).filter((i) => !used.has(i)).sort((a, b) => proxy(b) - proxy(a));
const remaining = Array.from({ length: 12 }, (_, k) => ({ week_start: day(7 + 7 * k) }));
const ownOut = [{ name: nm(free[1]!), status: "IL" as const, injury: "OUT" }, { name: nm(free[2]!), status: "IL" as const, injury: "OUT" }];
const run = (move: unknown, roster: AnalyzeInput["roster"] = [...mine.map(ref), ...ownOut]) => analyzeLeague({
  league: { teams: 14, roster_spots: 13 }, as_of: "2026-11-25", roster, seed: 1,
  outlook: { record: { wins: 4, losses: 4 }, remaining, playoffs: { teams: 4, first_week: day(7 + 7 * 12) }, standings: Array.from({ length: 13 }, (_, i) => ({ team: `T${i}`, wins: 4, losses: 4 })), weeks: 200, runs: 1500, move } as AnalyzeInput["outlook"],
} as AnalyzeInput, snapshot).outlook!;

describe("#77 received OUT player with no date", () => {
  // A bench player for the best free agent (issue #127: with measured weights, starters[9] for him gains too little for
  // a month out to stay positive, so give the roster's last bench player).
  const o = run({ give: [nm(mine[12]!)], get: [{ name: nm(free[0]!), injury: "OUT" }] });
  test("your own OUT players and the received one are separate scenarios", () => {
    expect(o.out_no_date!.players).toEqual([nm(free[1]!), nm(free[2]!)]);
    expect(o.move!.if_out_a_month!.players).toEqual([nm(free[0]!)]);
    expect(o.move!.if_out_a_month!.back_next_week).toBe("2026-11-30");
    expect(o.move!.if_out_a_month!.out_a_month).toBe("2026-12-23");
    expect((o.out_no_date!.if_out_a_month as Record<string, unknown>).move).toBeUndefined();
  });
  test("back in a month, a better player than the one given still adds wins", () => {
    const x = o.move!.if_out_a_month!;
    expect(x.delta_wins).toBeGreaterThan(0);
    expect(x.delta_wins).toBeLessThan(o.move!.delta_wins);
    expect(x.delta_wins).toBe(Math.round((x.expected_final_wins - o.expected_final_wins) * 100) / 100);
  }, 60000);
  test("the card shows the move both ways", () => {
    const c = o.card!.move!;
    expect(c.out_a_month).toMatchObject({ players: [nm(free[0]!)], back_next_week: "2026-11-30", return_date: "2026-12-23" });
    expect(c.out_a_month!.playoff!.before).toBe(c.playoff!.before);
    const html = renderOutlookCard(o.card!);
    expect(html).toContain(`${nm(free[0]!)} back Nov 30`);
    expect(html).toContain(`${nm(free[0]!)} out a month (back Dec 23)`);
    expect(html).toContain(`${c.out_a_month!.playoff!.before}% → ${c.out_a_month!.playoff!.after}%`);
  });
  test("a healthy received player: no out-a-month line", () => {
    const h = run({ give: [nm(starters[9]!)], get: [{ name: nm(free[0]!) }] });
    expect(h.move!.if_out_a_month).toBeUndefined();
    expect(h.card!.move!.out_a_month).toBeUndefined();
    expect(renderOutlookCard(h.card!)).not.toContain("out a month (back");
  }, 60000);
});

describe("#79 a name or {name} for give / get / add / drop", () => {
  const roster = mine.map(ref);
  test("outlook: object give matches the string form", () => {
    const s = run({ give: [nm(starters[9]!)], get: [nm(free[0]!)] }, roster);
    const obj = run({ give: [{ name: nm(starters[9]!), rank: 40, pct_rostered: 99 }], get: [{ name: nm(free[0]!) }] }, roster);
    expect(obj.move).toEqual(s.move!);
    const ad = run({ add: nm(free[0]!), drop: { name: nm(starters[9]!) } }, roster);
    const ad2 = run({ add: { name: nm(free[0]!) }, drop: nm(starters[9]!) }, roster);
    expect(ad.move).toEqual(ad2.move!);
  }, 60000);
  test("a bad shape names the field", () => {
    expect(() => run({ give: [42] }, roster)).toThrow("outlook.move.give: each item must be a name or {name}");
    expect(() => run({ get: [{ nom: "x" }] }, roster)).toThrow("outlook.move.get: each item must be a name or {name}");
    expect(() => run({ drop: 3 }, roster)).toThrow("outlook.move.drop: must be a name or {name}");
    expect(() => run({ give: nm(starters[9]!) }, roster)).toThrow("outlook.move.give: must be a list of names or {name}");
  });
  test("trade and waiver take names too", () => {
    const league = { teams: 14, roster_spots: 13 };
    const t = (give: unknown, get: unknown) => (analyzeLeague({ league, as_of: "2026-11-25", roster, trade: { weeks: 300, horizon: "weeks", give, get, other_roster: other.map(ref) } } as unknown as AnalyzeInput, snapshot) as { trade: { you?: unknown } }).trade;
    expect(t([nm(starters[9]!)], [nm(other[0]!)]).you).toEqual(t([ref(starters[9]!)], [ref(other[0]!)]).you);
    expect(() => t([null], [nm(other[0]!)])).toThrow("trade.give: each item must be a name or {name}");
    const w = (candidates: unknown) => (analyzeLeague({ league, as_of: "2026-11-25", roster, waiver: { weeks: 300, candidates } } as unknown as AnalyzeInput, snapshot) as { waiver: { moves: unknown } }).waiver.moves;
    expect(w([nm(free[3]!), nm(free[4]!)])).toEqual(w([ref(free[3]!), ref(free[4]!)]));
    expect(() => w([1])).toThrow("waiver.candidates: each item must be a name or {name}");
  }, 60000);
});

describe("#78 outlook: the matchup under way from its live score", () => {
  const weeks = [{ week_start: "2026-11-30", opponent: other.map(ref), opponent_name: "Them" }, ...Array.from({ length: 3 }, (_, k) => ({ week_start: day(14 + 7 * k) }))];
  const games_left = Object.fromEntries([...EARLY, ...LATE].map((t) => [t, 2]));
  const ahead = { you: { pts: 495, reb: 140, ast: 108, stl: 30, blk: 20, fg3m: 53, tov: 30, fgm: 190, fga: 380, ftm: 80, fta: 95 }, opponent: { pts: 328, reb: 103, ast: 68, stl: 14, blk: 7, fg3m: 28, tov: 51, fgm: 125, fga: 300, ftm: 50, fta: 70 } };
  const go = (so_far?: unknown, as_of = "2026-12-03") => analyzeLeague({
    league: { teams: 14, roster_spots: 13 }, as_of, roster: mine.map(ref), seed: 1,
    outlook: { record: { wins: 4, losses: 4 }, remaining: weeks, playoffs: { teams: 4, first_week: day(35) }, standings: Array.from({ length: 13 }, (_, i) => ({ team: `T${i}`, wins: 4, losses: 4 })), weeks: 300, runs: 1500, ...(so_far ? { so_far } : {}) },
  } as AnalyzeInput, snapshot).outlook!;
  const fresh = go(), live = go({ ...ahead, games_left });
  test("a lopsided live score changes the current week, and only it", () => {
    expect(fresh.per_week[0]!.current).toBe("fresh");
    expect(live.per_week[0]!.current).toBe("live");
    expect(live.per_week[0]!.win_pct).toBeGreaterThan(fresh.per_week[0]!.win_pct + 10);
    expect(live.per_week.slice(1).map((w) => w.win_pct)).toEqual(fresh.per_week.slice(1).map((w) => w.win_pct));
    expect(live.per_week.slice(1).every((w) => w.current === undefined)).toBe(true);
    expect(live.expected_final_wins).toBeGreaterThan(fresh.expected_final_wins);
  }, 60000);
  test("the card marks the current box", () => {
    expect(fresh.card!.weeks[0]!.current).toBe("fresh");
    expect(renderOutlookCard(fresh.card!)).toContain("· fresh week");
    expect(renderOutlookCard(live.card!)).toContain("· live");
    expect(renderOutlookCard(live.card!)).not.toContain("fresh week");
  });
  test("on the period's first day nothing is played yet: no mark; so_far is then not used", () => {
    const monday = go(undefined, "2026-11-30");
    expect(monday.per_week[0]!.current).toBeUndefined();
    const ignored = go({ ...ahead, games_left }, "2026-11-30");
    expect(ignored.assumptions[0]).toStartWith("outlook.so_far not used");
  }, 60000);
  test("so_far needs the current opponent's roster", () => {
    expect(() => analyzeLeague({ league: { teams: 14, roster_spots: 13 }, as_of: "2026-12-03", roster: mine.map(ref),
      outlook: { record: { wins: 4, losses: 4 }, remaining: [{ week_start: "2026-11-30" }], playoffs: { teams: 4, first_week: day(35) }, weeks: 100, runs: 100, so_far: { ...ahead, games_left } } } as AnalyzeInput, snapshot)).toThrow("outlook.so_far needs the current opponent's roster");
  });
});
