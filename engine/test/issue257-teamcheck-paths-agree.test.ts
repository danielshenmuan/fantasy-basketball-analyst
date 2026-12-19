import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, type PlayerSeason, type Snapshot } from "../src";
import { analyzeAny } from "../src/analyzeAny";
import { parseCategories } from "../src/anycat";

// ANA-257: the team check gave very different standings for the same roster on the standard-nine path and on the
// any-category path (with the same nine categories picked). Two causes: the standard-nine benchmark drafted last season's
// players while your own were valued on this season's form, and an open roster spot counted as an average rostered player
// on one path and as nobody on the other. Both paths should now land close together.
const fixture = fx.players as unknown as PlayerSeason[];
// The any-category path checks that the data has the extra stats; the nine categories never read them.
const ext = (a: PlayerSeason["averages"]) => ({
  ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, (a.reb * a.pts) / 400), td_rate: a.ast > 7 ? 0.05 : 0,
});
const nine = ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO"];
const full = ["James Harden", "Josh Giddey", "Darius Garland", "Jayson Tatum", "Quentin Grimes", "Onyeka Okongwu", "Kevin Porter", "Herb Jones", "Gui Santos"];

function both(snapshot: Snapshot, roster: string[], spots: number) {
  const input = { league: { teams: 12, roster_spots: spots, categories: nine, format: "h2h_one_win" as const }, roster: roster.map((name) => ({ name })) };
  const a = analyze(JSON.parse(JSON.stringify(input)), snapshot) as unknown as { ranking: { category: string; percentile: number }[] };
  const b = analyzeAny(JSON.parse(JSON.stringify(input)), snapshot, parseCategories(nine));
  const pa = Object.fromEntries(a.ranking.map((r) => [r.category, r.percentile]));
  const pb = Object.fromEntries(b.ranking.map((r) => [r.category, r.percentile]));
  return { pa, pb, b };
}
const gaps = (pa: Record<string, number>, pb: Record<string, number>) => nine.map((c) => Math.abs(pa[c]! - pb[c]!));

describe("ANA-257: the two team-check paths agree", () => {
  // Last season as in the fixture; this season every player scores half as much and rebounds 40% more (a whole league scoring less, as early in a season).
  const twoSeasons: Snapshot = {
    version: 1, generated_at: "2026-12-15T00:00:00Z", reference_season: "2025-26",
    players: fixture.map((p) => ({
      id: p.player_id, name: p.name,
      seasons: [
        { season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) },
        { season: "2026-27", gp: Math.min(p.gp, 30), mpg: p.mpg, averages: ext({ ...p.averages, pts: p.averages.pts * 0.5, reb: p.averages.reb * 1.4 }) },
      ],
    })),
  } as Snapshot;

  test("a full roster in a season whose form differs from last season's", () => {
    const { pa, pb } = both(twoSeasons, full, full.length);
    expect(Math.max(...gaps(pa, pb))).toBeLessThanOrEqual(10);
  });

  test("open roster spots count as an average rostered player on both paths", () => {
    const { pa, pb, b } = both(twoSeasons, full.slice(0, 7), full.length);
    expect(Math.max(...gaps(pa, pb))).toBeLessThanOrEqual(10);
    expect(b.percentile_basis.say).not.toContain("this week's games");
  });
});
