import { describe, expect, test } from "bun:test";
import { analyzeLeague, renderTradeCard, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { rankGap, vetoNote, VETO_RANK_GAP, VETO_RANK_RATIO, VETO_ROSTERED_GAP, type LookPlayer } from "../src/veto";
import { day, EARLY, LATE, mine, other, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/** Issue #50: the veto-risk note. Information only: no number and no order of offers depends on it. */
const p = (name: string, hostRank?: number, pctRostered?: number, engineRank = 100): LookPlayer =>
  ({ id: name.length, name, engineRank, ...(hostRank !== undefined ? { hostRank } : {}), ...(pctRostered !== undefined ? { pctRostered } : {}) });

describe("vetoNote", () => {
  test("a clearly lopsided one-for-one carries the note, in plain words with both players", () => {
    const n = vetoNote([p("Giver", 160, 30)], [p("Getter", 40, 95)], "league_vote")!;
    expect(n.basis).toBe("one_for_one");
    expect(n.rank_source).toBe("host");
    expect(n.rank_ratio).toBe(4);
    expect(n.rank_gap).toBe(120);
    expect(n.rostered_gap).toBe(65);
    expect(n.text).toBe("This may look lopsided to your league: Giver is ranked 160th and 30% rostered, Getter is ranked 40th and 95% rostered. Leagues that vote on trades may veto it.");
  });
  test("a balanced one-for-one carries none", () => {
    expect(vetoNote([p("Giver", 52, 90)], [p("Getter", 40, 95)], "league_vote")).toBeUndefined();
    expect(vetoNote([p("Giver", 150, 40)], [p("Getter", 120, 60)])).toBeUndefined();
  });
  test("either direction: giving the better player is flagged the same way", () => {
    expect(vetoNote([p("Star", 10, 100)], [p("Bench", 200, 20)], "commissioner")!.text).toContain("A commissioner who reviews trades may veto it.");
  });
  test("no trade review in the league: no note; review not known: a general caution", () => {
    expect(vetoNote([p("Giver", 160, 30)], [p("Getter", 40, 95)], "none")).toBeUndefined();
    const n = vetoNote([p("Giver", 160, 30)], [p("Getter", 40, 95)])!;
    expect(n.trade_review).toBe("unknown");
    expect(n.text).toEndWith("In leagues that review trades, deals that look this uneven can be vetoed.");
  });
  test("a host rank missing for anyone: the engine's value rank for everyone, said so", () => {
    const n = vetoNote([p("Giver", undefined, undefined, 300)], [p("Getter", 40, undefined, 25)])!;
    expect(n.rank_source).toBe("engine");
    expect(n.you_get.rank).toBe(25);
    expect(n.text).toContain("(ranks by this model's player value)");
  });
  test("two for one: the best player on each side", () => {
    const n = vetoNote([p("A", 150, 50), p("B", 170, 45)], [p("Star", 20, 100)], "league_vote")!;
    expect(n.basis).toBe("best_player");
    expect(n.you_give.name).toBe("A");
    expect(n.text).toStartWith("Comparing the best player on each side, this may look lopsided");
    expect(vetoNote([p("A", 30, 98), p("B", 170, 45)], [p("Star", 20, 100)], "league_vote")).toBeUndefined();
  });
  test("percent rostered alone can flag it, and without ranks (roto) only percent rostered is compared", () => {
    expect(vetoNote([p("Giver", 60, 30)], [p("Getter", 40, 95)])).toBeDefined();
    const roto = (n: string, pct: number): LookPlayer => ({ id: n.length, name: n, pctRostered: pct });
    const n = vetoNote([roto("Giver", 20)], [roto("Getterr", 99)])!;
    expect(n.rank_source).toBe("none");
    expect(n.rank_gap).toBeUndefined();
    expect(n.text).toContain("Giver is 20% rostered, Getterr is 99% rostered");
    expect(vetoNote([roto("Giver", 70)], [roto("Getterr", 99)])).toBeUndefined();
  });
  test("thresholds, at the edge", () => {
    expect(rankGap(20, 60)).toEqual({ ratio: 3, gap: 40 });
    const lo = Math.ceil(VETO_RANK_GAP / (VETO_RANK_RATIO - 1)), hi = Math.ceil(lo * VETO_RANK_RATIO);
    expect(vetoNote([p("G", hi)], [p("H", lo)])).toBeDefined();
    expect(vetoNote([p("G", hi - 1)], [p("H", lo)])).toBeUndefined();
    expect(vetoNote([p("G", 50, 90 - VETO_ROSTERED_GAP)], [p("H", 45, 90)])).toBeDefined();
    expect(vetoNote([p("G", 50, 91 - VETO_ROSTERED_GAP)], [p("H", 45, 90)])).toBeUndefined();
  });
});

describe("veto note in the trade output and card", () => {
  const days: Record<string, string[]> = {};
  for (let i = 0; i < 56; i++) days[day(i)] = [...(i % 7 < 4 ? EARLY : []), ...(i % 7 >= 3 ? LATE : [])];
  const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
  const league = { teams: 14, roster_spots: 13 };
  const run = (lg: AnalyzeInput["league"], trade: AnalyzeInput["trade"], roster: AnalyzeInput["roster"] = mine.map(ref)) =>
    (analyzeLeague({ league: lg, roster, trade } as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;
  const give = ref(starters[0]!), get = ref(lateBench[3]!);
  const one = { weeks: 800, lineup_slots: 10, give: [give], get: [get], other_roster: [...other.map(ref), get] };
  const strip = (o: TradeOutput) => { const { veto_note: _v, market: _m, card: _c, ...rest } = o; return JSON.stringify(rest); };

  test("lopsided by host rank and percent rostered: the note, and the same numbers as without it", () => {
    const plain = run({ ...league, trade_review: "none" }, one);
    const lop = run({ ...league, trade_review: "league_vote" }, { ...one, give: [{ ...give, rank: 160, pct_rostered: 30 }], get: [{ ...get, rank: 40, pct_rostered: 95 }] });
    expect(lop.veto_note!.rank_source).toBe("host");
    expect(lop.veto_note!.text).toContain("Leagues that vote on trades may veto it.");
    expect(lop.card!.notes).toContain(lop.veto_note!.text);
    expect(renderTradeCard(lop.card!)).toContain("may look lopsided to your league");
    expect(strip(lop)).toBe(strip(plain));
    // Issue #227: the header also shows Yahoo ownership; nothing else on the card changes.
    const { notes: a, header: { market: hm, ...ha }, ...ca } = lop.card!, { notes: b, header: hb, ...cb } = plain.card!;
    expect(hm).toContain("Yahoo % rostered");
    expect(ha).toEqual(hb);
    expect(ca).toEqual(cb);
    expect(a.filter((n) => n !== lop.veto_note!.text)).toEqual(b);
  });
  test("balanced by host rank: no note; trade review none: no note", () => {
    expect(run(league, { ...one, give: [{ ...give, rank: 50, pct_rostered: 90 }], get: [{ ...get, rank: 45, pct_rostered: 92 }] }).veto_note).toBeUndefined();
    expect(run({ ...league, trade_review: "none" }, { ...one, give: [{ ...give, rank: 160, pct_rostered: 30 }], get: [{ ...get, rank: 40, pct_rostered: 95 }] }).veto_note).toBeUndefined();
  });
  test("host rank read with the rosters counts too", () => {
    const roster = mine.map(ref).map((r) => (r.name === give.name ? { ...r, rank: 170, pct_rostered: 25 } : r));
    const o = run(league, { ...one, other_roster: [...other.map(ref), { ...get, rank: 30, pct_rostered: 99 }] }, roster);
    expect(o.veto_note!.you_give).toEqual({ name: give.name, rank: 170, pct_rostered: 25 });
  });
  test("search: the same offers, numbers and order whatever the ranks say; the note sits beside an offer", () => {
    const search = { weeks: 800, lineup_slots: 10, search: true, top: 5, other_roster: other.map(ref) };
    const plain = run({ ...league, trade_review: "none" }, search);
    expect(plain.offers!.length).toBeGreaterThan(0);
    // Make every acquired player look like a star and every given player a deep bench piece.
    const theirs = other.map(ref).map((r) => ({ ...r, rank: 5, pct_rostered: 100 }));
    const ours = mine.map(ref).map((r) => ({ ...r, rank: 300, pct_rostered: 5 }));
    const lop = run({ ...league, trade_review: "league_vote" }, { ...search, other_roster: theirs }, ours);
    expect(lop.offers!.every((o) => o.veto_note !== undefined)).toBe(true);
    expect(lop.offers!.map(({ veto_note: _v, market: _m, ...o }) => o)).toEqual(plain.offers!);
    expect(lop.card!.offers).toEqual(plain.card!.offers);
    const lines = lop.card!.notes.filter((n) => n.includes("lopsided"));
    expect(lines.length).toBe(Math.min(5, lop.offers!.length));
    expect(lop.card!.notes.at(-1)).toBe("Leagues that vote on trades may veto such a trade.");
  }, 60000);
});
