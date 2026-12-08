import { describe, expect, test } from "bun:test";
import { analyzeLeague, renderTradeCard, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { day, EARLY, LATE, mine, nm, other, ref, snapshot as base, starters, lateBench } from "./daily-moves.fixture";

/**
 * Issue #113: a give or get name that is not matched (misspelled or ambiguous) must not be scored as if the player were not in
 * the trade. "Kevin Durrant" for SGA was scored as getting SGA for nothing (+9.8 category wins). The trade is not scored: the
 * output carries `unresolved` with the candidates, and the card asks which player, with no headline, bars or roster line.
 */
const days: Record<string, string[]> = {};
for (let i = 0; i < 56; i++) {
  const w = Math.floor(i / 7), d = i % 7;
  const heavy = w < 2 ? EARLY : LATE, light = w < 2 ? LATE : EARLY;
  days[day(i)] = [...([0, 1, 3, 5].includes(d) ? heavy : []), ...([2, 4].includes(d) ? light : [])];
}
const snapshot: Snapshot = { ...base, schedule: { source: "test", days } };
const league = { teams: 14, roster_spots: 13 };
const run = (lg: AnalyzeInput["league"], trade: AnalyzeInput["trade"]) =>
  (analyzeLeague({ league: lg, roster: mine.map(ref), trade } as AnalyzeInput, snapshot) as { trade: TradeOutput; warnings: string[] }).trade;
const giveName = nm(starters[0]!), getName = nm(lateBench[3]!);
/** One letter doubled: a typo that matches nobody. */
const typo = (n: string) => { const i = n.indexOf(" ") + 2; return n.slice(0, i) + n[i - 1] + n.slice(i); };
const trade = (give: string, get: string, extra: Record<string, unknown> = {}) =>
  ({ weeks: 1000, lineup_slots: 10, give: [{ name: give }], get: [{ name: get }], other_roster: [...other.map(ref), ref(lateBench[3]!)], ...extra });

describe("issue #113: a trade with an unmatched name is not scored", () => {
  test("the typo really matches nobody", () => {
    expect(typo(giveName)).not.toBe(giveName);
  });

  for (const lg of [league, { ...league, lineup_lock: "daily" as const }, { ...league, format: "h2h_each_category" as const }]) {
    test(`misspelled give name (${JSON.stringify(lg)}): no numbers, unresolved with the real player as a candidate`, () => {
      const o = run(lg as AnalyzeInput["league"], trade(typo(giveName), getName));
      expect(o.you).toBeUndefined();
      expect(o.other_team).toBeUndefined();
      expect(o.next_weeks).toBeUndefined();
      expect(o.unresolved).toHaveLength(1);
      const u = o.unresolved![0]!;
      expect(u).toMatchObject({ input: typo(giveName), side: "give", status: "not_found" });
      expect(u.candidates).toContain(giveName);
      const c = o.card!;
      expect(c.headline).toBeUndefined();
      expect(c.next).toBeUndefined();
      expect(c.categories).toBeUndefined();
      expect(c.header.roster_rule).toBeUndefined();
      expect(c.header.give).toBeUndefined();
      expect(c.unresolved![0]).toBe(`Can't score this trade yet: which player is "${typo(giveName)}"? (${u.candidates.join(", ")})`);
      const html = renderTradeCard(c).split("</style>")[1]!;
      expect(html).toContain("Can&#39;t score this trade yet");
      expect(html).not.toContain("fa-big");
      expect(html).not.toContain("fa-div");
    });
  }

  test("misspelled get name: the same, on the get side", () => {
    const o = run(league, trade(giveName, typo(getName)));
    expect(o.you).toBeUndefined();
    expect(o.unresolved!.map((u) => [u.input, u.side])).toEqual([[typo(getName), "get"]]);
    expect(o.unresolved![0]!.candidates).toContain(getName);
  });

  test("an ambiguous name (a bare surname several players share) is unresolved with every candidate", () => {
    // Find a surname two players in the data share.
    const by = new Map<string, string[]>();
    for (const p of snapshot.players) { const s = p.name.split(" ").pop()!; by.set(s, [...(by.get(s) ?? []), p.name]); }
    const [sur, all] = [...by].find(([s, v]) => v.length > 1 && !s.endsWith("."))!;
    const o = run(league, trade(giveName, sur));
    expect(o.you).toBeUndefined();
    const u = o.unresolved!.find((x) => x.side === "get")!;
    expect(u.status).toBe("ambiguous");
    for (const n of all) expect(u.candidates).toContain(n);
  });

  test("both sides unresolved: one question per name, no numbers", () => {
    const o = run(league, trade(typo(giveName), typo(getName)));
    expect(o.unresolved!.map((u) => u.side)).toEqual(["give", "get"]);
    expect(o.card!.unresolved).toHaveLength(2);
    expect(o.card!.headline).toBeUndefined();
  });

  test("names still says how each typed name was read, so the skill stops and asks", () => {
    const o = run(league, trade(typo(giveName), getName));
    expect(o.names.find((n) => n.input === `${typo(giveName)} (give)`)?.status).toBe("not_found");
  });

  test("a correctly typed trade is still scored", () => {
    const o = run(league, trade(giveName, getName));
    expect(o.unresolved).toBeUndefined();
    expect(o.you).toBeDefined();
    expect(o.card!.headline).toBeDefined();
  });
});
