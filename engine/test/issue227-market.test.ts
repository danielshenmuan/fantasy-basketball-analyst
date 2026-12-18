import { describe, expect, test } from "bun:test";
import { analyzeLeague, type AnalyzeInput } from "../src";
import type { TradeOutput } from "../src/analyze";
import { renderTradeCard } from "../src/card";
import { tradeMarket } from "../src/veto";
import { day, mine, other, ref, snapshot, starters, lateBench } from "./daily-moves.fixture";

/** Issue #227: whether the other owner would accept leans on Yahoo ownership, not on this model's rank. */
describe("issue #227: Yahoo ownership beside our rank", () => {
  test("they get the more-rostered player: it may appeal to them", () => {
    const m = tradeMarket([{ id: 1, name: "A", pctRostered: 87, hostRank: 40, engineRank: 27 }], [{ id: 2, name: "B", pctRostered: 64, hostRank: 95, engineRank: 109 }])!;
    expect(m.give).toEqual([{ name: "A", pct_rostered: 87, yahoo_rank: 40, our_rank: 27 }]);
    expect(m.leans).toBe("them");
    expect(m.rostered_gap).toBe(23);
    expect(m.text).toBe("By Yahoo % rostered, how the other owner sees players: you give A (87%), you get B (64%). They get the more-rostered player (by 23 points), so it may appeal to them.");
  });
  test("you get the more-rostered player, even if our rank likes yours better: they may be slow to accept", () => {
    const m = tradeMarket([{ id: 1, name: "A", pctRostered: 40, engineRank: 20 }], [{ id: 2, name: "B", pctRostered: 90, engineRank: 60 }])!;
    expect(m.leans).toBe("you");
    expect(m.text).toContain("You get the more-rostered player (by 50 points), so they may be slow to accept.");
  });
  test("packages compare the best-rostered player on each side", () => {
    const m = tradeMarket([{ id: 1, name: "A", pctRostered: 70 }, { id: 3, name: "C", pctRostered: 95 }], [{ id: 2, name: "B", pctRostered: 90 }])!;
    expect(m.leans).toBe("them");
    expect(m.text).toContain("They get the more-rostered best-rostered player".replace("more-rostered best-rostered", "more-rostered best-rostered"));
  });
  test("without % rostered for every player: players listed, no lean", () => {
    const m = tradeMarket([{ id: 1, name: "A", engineRank: 5 }], [{ id: 2, name: "B", pctRostered: 50 }])!;
    expect(m.leans).toBeUndefined();
    expect(m.text).toBeUndefined();
  });

  const run = (give: object, get: object) => (analyzeLeague({
    league: { teams: 14, roster_spots: 13 }, roster: mine.map(ref), as_of: day(-1),
    trade: { weeks: 300, lineup_slots: 10, horizon: "weeks", give: [give], get: [get], other_roster: [...other.map(ref), get] },
  } as unknown as AnalyzeInput, snapshot) as { trade: TradeOutput }).trade;

  test("a trade with Yahoo ownership carries `market` and the card says it; the numbers are the same without it", () => {
    const withPct = run({ ...ref(starters[0]!), pct_rostered: 91, rank: 30 }, { ...ref(lateBench[3]!), pct_rostered: 55, rank: 140 });
    const plain = run(ref(starters[0]!), ref(lateBench[3]!));
    expect(withPct.market!.leans).toBe("them");
    expect(withPct.market!.get[0]!.yahoo_rank).toBe(140);
    expect(typeof withPct.market!.get[0]!.our_rank).toBe("number");
    expect(withPct.card!.header.market).toContain("Yahoo % rostered: you give");
    expect(renderTradeCard(withPct.card!)).toContain("(more appealing to them)");
    expect(plain.market).toBeUndefined();
    expect(withPct.you).toEqual(plain.you);
    expect(withPct.other_team).toEqual(plain.other_team);
  }, 120000);
});
