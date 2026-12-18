import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import { renderWaiverCard } from "../src/card-waiver";
import { addDays } from "../src/availability";
import { classifyCategories, DECIDED_CUTOFF, DECIDED_MIN_SHARE_PLAYED, gapText, type ClassifyInput } from "../src/catstatus";
import { buildPool, FALLBACK, PER_CATEGORY, PER_TARGET, POOL_CAP, SCREENED_POOL_CAP } from "../src/pool";
import type { WeeklyTotals } from "../src/matchup";
import { CATEGORIES } from "../src/types";

/** Issue #47: decided / in play / swing, the early-period guard, the user's exclusions; issue #48: the free-agent pool. */

const T = (x: Partial<WeeklyTotals> = {}): WeeklyTotals => ({ pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fg3m: 0, tov: 0, fgm: 0, fga: 0, ftm: 0, fta: 0, ...x });
const even = T({ pts: 300, reb: 120, ast: 70, stl: 22, blk: 14, fg3m: 35, tov: 40, fgm: 110, fga: 230, ftm: 60, fta: 75 });

describe("classifyCategories: the early-period guard and the cutoff", () => {
  // REB: you are well behind, quoted near 0 even after your best pickups, but nowhere near out of reach.
  const base = (sharePlayed: number, reb: number): ClassifyInput => ({
    categories: ["REB"], chance: { REB: reb },
    me: { banked: T({ reb: 60 }), remaining: T({ reb: 80 }), share: 1 - sharePlayed },
    opponent: { banked: T({ reb: 90 }), remaining: T({ reb: 80 }), share: 1 - sharePlayed },
    pool: [], adds: 0, sharePlayed, scale: 1, simulate: () => ({ REB: reb }),
  });
  test("no category is decided before the measured share of the period is played", () => {
    const s = classifyCategories(base(DECIDED_MIN_SHARE_PLAYED - 0.01, 0.001))[0]!;
    expect(s.status).toBe("in_play");
  });
  test("from the guard on, a category under the cutoff after the best pickups is decided", () => {
    const s = classifyCategories(base(DECIDED_MIN_SHARE_PLAYED, 0.001))[0]!;
    expect(s).toMatchObject({ status: "decided", decided_for: "opponent", reason: "reach_test", gap: -30 });
  });
  test("just over the cutoff: in play (when unsure, in play)", () => {
    expect(classifyCategories(base(0.9, DECIDED_CUTOFF + 0.005))[0]!.status).toBe("in_play");
  });
  test("the best pickups are what the test uses: a free agent who closes the gap keeps it in play", () => {
    const i = base(0.8, 0.001);
    i.pool = [T({ reb: 60 })]; i.adds = 1;
    i.simulate = (me) => ({ REB: me.remaining.reb > 100 ? 0.4 : 0.001 });
    const s = classifyCategories(i)[0]!;
    expect(s.reach_pct).toBe(40);
    expect(s.status).toBe("in_play");
  });
  test("mathematically out of reach: decided at any point of the period", () => {
    const i = base(0.05, 0.0);
    i.me = { banked: T({ reb: 10 }), remaining: T({ reb: 5 }), share: 0.95 };
    i.opponent = { banked: T({ reb: 400 }), remaining: T({ reb: 200 }), share: 0.95 };
    expect(classifyCategories(i)[0]!).toMatchObject({ status: "decided", reason: "out_of_reach" });
  });
  test("a lead is decided only when the opponent's best pickups leave it out of his reach", () => {
    const i: ClassifyInput = { ...base(0.7, 0.999), me: { banked: T({ reb: 90 }), remaining: T({ reb: 80 }), share: 0.3 }, opponent: { banked: T({ reb: 60 }), remaining: T({ reb: 80 }), share: 0.3 } };
    i.pool = [T({ reb: 70 })]; i.adds = 1;
    i.simulate = (_me, opp) => ({ REB: opp.remaining.reb > 100 ? 0.75 : 0.999 });
    expect(classifyCategories(i)[0]!.status).toBe("in_play");
    i.simulate = () => ({ REB: 0.999 });
    expect(classifyCategories(i)[0]!).toMatchObject({ status: "decided", decided_for: "you" });
  });
  test("swing: close, and your best pickups move it 5 points or more", () => {
    const i: ClassifyInput = { ...base(0.5, 0.5), me: { banked: even, remaining: even, share: 0.5 }, opponent: { banked: even, remaining: even, share: 0.5 }, chance: { REB: 0.5 } };
    i.pool = [T({ reb: 20 })]; i.adds = 1;
    i.simulate = (me) => ({ REB: me.remaining.reb > 120 ? 0.58 : 0.5 });
    expect(classifyCategories(i)[0]!.status).toBe("swing");
  });
  test("the gap reads as the user sees it", () => {
    expect(gapText("REB", -54)).toBe("REB down 54");
    expect(gapText("TO", -3)).toBe("TO up 3");
    expect(gapText("FG%", 2.14)).toBe("FG% up 2.1 pts");
  });
});

// ---- a daily matchup late in the week: one category far out of reach --------------------------------------------------
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => (t === "MIA" ? i < 3 : t === "PHX" ? i >= 3 : t === "BOS" || t === "NYK" ? i % 2 === 0 : i % 2 === 1));
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: p.averages }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(30, 43).map((i) => ({ name: nm(i) }));
const fa = rank.slice(0, 40).filter((i) => !rank.slice(30, 53).includes(i) && teamOf(i) !== "MIA");
const candidates = fa.slice(0, 8).map((i) => ({ name: nm(i) }));
// Saturday: Saturday's and Sunday's games are left (day 5: PHX LAL DEN, day 6: PHX BOS NYK).
const games_left = { PHX: 2, LAL: 1, DEN: 1, BOS: 1, NYK: 1, MIA: 0 };
const you = { pts: 520, reb: 120, ast: 130, stl: 38, blk: 22, fg3m: 60, tov: 70, fgm: 190, fga: 400, ftm: 90, fta: 115 };
const opp = { ...you, reb: 420, pts: 515 };
const run = (extra: object = {}, stream: object = {}) => analyze({
  league: { teams: 12, roster_spots: 13, lineup_lock: "daily" }, roster, as_of: day(5), ...extra,
  matchup: { week_start: day(0), weeks: 800, lineup_slots: 10, opponent, so_far: { you, opponent: opp, games_left }, daily: { stream: { candidates, adds_left: 2, ...stream } } },
}, snapshot).matchup!;

describe("a decided category is listed once, and no pick is explained by it", () => {
  const m = run();
  const st = m.category_status!;
  const card = m.streaming_card!;
  test("REB, down 300 with two days left, is decided (out of reach); the share played is past the guard", () => {
    expect(st.share_played).toBeGreaterThanOrEqual(DECIDED_MIN_SHARE_PLAYED);
    expect(st.categories.find((c) => c.category === "REB")).toMatchObject({ status: "decided", decided_for: "opponent", gap: -300 });
    expect(st.categories.map((c) => c.category)).toEqual([...CATEGORIES]);
  });
  test("the card lists each decided category once", () => {
    const names = card.decided!.map((d) => d.category);
    expect(names).toContain("REB");
    expect(new Set(names).size).toBe(names.length);
    const html = renderStreamingCard(card);
    expect(html.split("REB down 300").length - 1).toBe(1);
  });
  test("no pick or alternative names a decided category; live ones carry their gap", () => {
    const decided = new Set(card.decided!.map((d) => d.category));
    for (const p of [...card.plan, ...card.alternatives]) for (const c of p.categories ?? []) expect(decided.has(c.name as never)).toBe(false);
    for (const g of card.live_gaps ?? []) expect(decided.has(g.category as never)).toBe(false);
  });
  test("each move: its category effect, and its expected totals in the live categories only", () => {
    const mv = m.daily!.streaming!.moves;
    expect(mv.length).toBeGreaterThan(0);
    for (const x of mv) {
      expect(Object.keys(x.categories_delta_points!).sort()).toEqual([...CATEGORIES].sort());
      expect(x.expected).toBeDefined();
      expect("REB" in x.expected!).toBe(false);
    }
  });
});

describe("the user's availability: excluded players never appear, doubtful ones count at reduced games", () => {
  const plain = run();
  const top = plain.daily!.streaming!.moves[0]!.add;
  const m = run({ availability: { exclude: [top] } });
  test("an excluded player is in no move, plan step, timeline or card", () => {
    const d = m.daily!;
    expect(d.streaming!.moves.some((x) => x.add === top)).toBe(false);
    expect(d.stream_plan!.steps.some((x) => x.add === top)).toBe(false);
    expect(d.stream_plan!.timeline.some((x) => x.holder === top || x.add === top)).toBe(false);
    expect(renderStreamingCard(m.streaming_card!)).not.toContain(top);
    expect(d.notes.join(" ")).toContain("not playing");
  });
  test("a doubtful player is counted at half his games", () => {
    const d = run({ availability: { doubtful: [top] } }).daily!.streaming!.moves.find((x) => x.add === top);
    const p = plain.daily!.streaming!.moves[0]!;
    expect(d).toBeDefined();
    expect(d!.days_played).toEqual(p.days_played);
    expect(d!.expected!.PTS).toBeCloseTo(p.expected!.PTS! / 2, 0);
  });
  test("an excluded waiver candidate never appears", () => {
    const w = analyze({ league: { teams: 12, roster_spots: 13 }, roster, waiver: { weeks: 300, lineup_slots: 10, candidates } }, snapshot).waiver!;
    const first = w.moves[0]!.add;
    const w2 = analyze({ league: { teams: 12, roster_spots: 13 }, roster, availability: { exclude: [first] }, waiver: { weeks: 300, lineup_slots: 10, candidates } }, snapshot).waiver!;
    expect(w2.moves.some((x) => x.add === first)).toBe(false);
    expect(w2.not_ranked.some((x) => x.add === first)).toBe(false);
    expect(renderWaiverCard(w2.card!)).not.toContain(first);
  });
});

describe("buildPool: the free-agent pool built around the deciding categories (issue #48)", () => {
  const P = (prefix: string, n: number, extra: (i: number) => object = () => ({})) => Array.from({ length: n }, (_, i) => ({ name: `${prefix} Player${i}`, ...extra(i) }));
  test("top per category, merged round by round, de-duplicated, Out and excluded dropped, fallback by percent rostered", () => {
    const ast = [...P("Ast", 20, (i) => (i === 1 ? { injury: "OUT" } : {}))];
    const tpm = [{ name: "Ast Player0" }, ...P("Tpm", 20)];
    const pct = P("Pct", 10);
    const { candidates: c, info } = buildPool([{ by: "AST", window: "last7", players: ast }, { by: "3PM", window: "last15", players: tpm }, { by: "pct_rostered", players: pct }], { exclude: new Set(["tpm player2"]) });
    expect(c.slice(0, 3).map((x) => x.name)).toEqual(["Ast Player0", "Pct Player0", "Tpm Player0"]);
    expect(c.some((x) => x.name === "Ast Player1")).toBe(false);
    expect(c.some((x) => x.name === "Tpm Player2")).toBe(false);
    expect(c.filter((x) => x.name.startsWith("Ast")).length).toBe(PER_CATEGORY - 1);
    expect(c.filter((x) => x.name.startsWith("Pct")).length).toBe(FALLBACK);
    expect(info.sorts).toEqual(["AST (last 7 days)", "3PM (last 15 days)", "percent rostered"]);
    expect(info.dropped).toMatchObject({ tagged_out: 1, excluded: 1 });
    expect(info.simulated).toBe(c.length);
  });
  test("a screened run keeps a deeper pool (issue #187)", () => {
    const lists = ["AST", "3PM", "PTS", "STL", "BLK", "REB", "FG%", "FT%"].map((by) => ({ by, players: P(by, 25) }));
    const deep = buildPool(lists, { cap: SCREENED_POOL_CAP });
    expect(deep.candidates.length).toBe(SCREENED_POOL_CAP);
    expect(deep.info.dropped.over_cap).toBe(8 * PER_CATEGORY - SCREENED_POOL_CAP);
    const def = buildPool(lists, {});
    expect(def.candidates.length).toBe(POOL_CAP);
    expect(deep.candidates.slice(0, POOL_CAP)).toEqual(def.candidates);
  });
  test("targets get more players and come first; the pool is capped", () => {
    const lists = ["AST", "3PM", "PTS", "STL", "BLK"].map((by) => ({ by, players: P(by, 25) }));
    const { candidates: c, info } = buildPool(lists, { targets: ["BLK"] });
    expect(c.length).toBe(POOL_CAP);
    expect(c[0]!.name).toBe("BLK Player0");
    expect(c.filter((x) => x.name.startsWith("BLK")).length).toBe(PER_TARGET);
    expect(info.dropped.over_cap).toBe(PER_TARGET + 4 * PER_CATEGORY - POOL_CAP);
  });
  test("players with no game left are dropped; more games first within a round", () => {
    const { candidates: c } = buildPool([{ by: "AST", players: P("A", 3) }, { by: "REB", players: P("R", 3) }], { games: (x) => (x.name === "A Player0" ? 0 : x.name.startsWith("R") ? 3 : 1) });
    expect(c.map((x) => x.name)).toEqual(["R Player0", "R Player1", "A Player1", "R Player2", "A Player2"]);
  });
  test("a daily streaming request can send the sorted lists instead of candidates, and the output says how the pool was built", () => {
    const m = run({}, { candidates: undefined, candidate_lists: [{ by: "PTS", window: "last15", players: candidates }, { by: "pct_rostered", players: candidates.slice(0, 2) }] });
    const pool = m.daily!.streaming!.pool!;
    expect(pool.sorts).toEqual(["PTS (last 15 days)", "percent rostered"]);
    expect(pool.read).toBe(candidates.length + 2);
    expect(pool.simulated).toBeGreaterThan(0);
    expect(m.daily!.streaming!.moves.length).toBeGreaterThan(0);
  });
});
