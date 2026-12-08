import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, renderMatchupCard, renderStreamingCard, type PlayerSeason, type Snapshot } from "../src";
import type { AnyAnalyzeOutput } from "../src/analyzeAny";
import { addDays } from "../src/availability";
import { prepareSoFar } from "../src/sofar";

/**
 * Issue #108: a custom-category live score sent with `tov` (the key in the matchup skill's own example) dropped the turnovers,
 * and the card said nothing. `tov` is read as turnovers, and a stat counted from 0 or a key ignored is said on the cards.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t, j) => (i + j) % 2 === 0);
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(40, 53).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(24, 37).map((i) => ({ name: nm(i) }));
const candidates = rank.slice(5, 12).map((i) => ({ name: nm(i) }));
const games_left = Object.fromEntries(TEAMS.map((t) => [t, 1]));
// The repro's eleven categories, including MIN, TO and PF.
const cats = ["Minutes", "Field goal percentage", "Free throw percentage", "3-pointers made", "Points", "Rebounds", "Assists", "Steals", "Blocks", "Turnovers", "Personal fouls"];
const page = (to: Record<string, number>) => ({ minutes: 600, fgm: 80, fga: 170, ftm: 30, fta: 40, fg3m: 20, reb: 120, ast: 50, stl: 15, blk: 8, pf: 40, ...to });
const run = (you: object, opp: object, daily = false) => (analyzeLeague({
  league: { teams: 14, roster_spots: 13, categories: cats, ...(daily ? { lineup_lock: "daily" as const } : {}) }, roster, as_of: day(5),
  matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent, so_far: { you, opponent: opp, games_left } as never, ...(daily ? { daily: { stream: { candidates, adds_left: 1 } } } : {}) },
} as never, snapshot) as AnyAnalyzeOutput).matchup!;
const to = (m: ReturnType<typeof run>) => m.category_status!.categories.find((c) => c.category === "TO")!;

describe("custom-category so_far: tov is turnovers (issue #108)", () => {
  test("tov gives the same TO gap as turnovers (you 48, opponent 76: 28 ahead), with no note", () => {
    const a = run(page({ tov: 48 }), page({ tov: 76 }));
    const b = run(page({ turnovers: 48 }), page({ turnovers: 76 }));
    expect(to(b).gap).toBe(-28);
    expect(to(a).gap).toBe(-28);
    expect(a.category_status).toEqual(b.category_status);
    expect(a.so_far_notes).toBeUndefined();
    expect((a.card.notes ?? []).filter((n) => /live score|so far/i.test(n))).toEqual([]);
  });
  test("prepareSoFar: the other names (tov, to, min, 3pm, 3pa) are read as the base stat", () => {
    const p = prepareSoFar({ tov: 5, min: 100, "3pm": 7, "3pa": 20 }, { to: 9 }, ["turnovers", "minutes", "fg3m", "fg3a"], ["TO", "MIN", "3PM", "3PA"]);
    expect(p.you).toMatchObject({ turnovers: 5, minutes: 100, fg3m: 7, fg3a: 20 });
    expect(p.opponent.turnovers).toBe(9);
    expect("tov" in p.you).toBe(false);
    expect(p.notes.join(" ")).not.toContain("does not know");
  });
  test("both tov and turnovers, disagreeing: turnovers is used and the mismatch is said", () => {
    const p = prepareSoFar({ tov: 48, turnovers: 50 }, { turnovers: 76 }, ["turnovers"], ["TO"]);
    expect(p.you.turnovers).toBe(50);
    expect(p.notes.join(" ")).toContain("so_far gives tov (48) and turnovers (50) for your side: turnovers is used");
  });
});

describe("a live-score warning is on the cards, not only in the JSON (issue #108)", () => {
  test("a missing stat: the matchup card says it was counted from 0", () => {
    const { pf: _p, ...noPf } = page({ tov: 48 });
    const m = run(noPf, page({ tov: 76 }));
    expect(m.so_far_notes!.join(" ")).toContain("so_far is missing pf for your side");
    expect(m.card.notes).toContain("Fouls so far weren't read for your side: counted from 0.");
    expect(renderMatchupCard(m.card)).toContain("Fouls so far weren&#39;t read for your side");
  });
  test("an unknown key: the matchup card names it", () => {
    const m = run(page({ tov: 48, turnover: 1 }), page({ tov: 76 }));
    expect(m.card.notes).toContain("Live score: turnover not recognised, ignored.");
  });
  test("the streaming card carries the same line", () => {
    const m = run(page({ tov: 48 }), page({ tov: 76, threes: 3 }), true);
    expect(m.streaming_card!.notes).toContain("Live score: threes not recognised, ignored.");
    expect(renderStreamingCard(m.streaming_card!)).toContain("threes not recognised");
  });
  test("prepareSoFar: one card line per missing group, and turnovers spelled out", () => {
    const p = prepareSoFar({ pf: 4 }, { turnovers: 3, pf: 5 }, ["turnovers", "pf"], ["TO", "PF"]);
    expect(p.cardNotes).toEqual(["Turnovers so far weren't read for your side: counted from 0."]);
  });
});

describe("nine-category so_far: other names read, unknown keys said (issue #108)", () => {
  const nine = (you: object, opp: object) => analyze({
    league: { teams: 12, roster_spots: 13 }, roster, as_of: day(5),
    matchup: { week_start: day(0), weeks: 300, lineup_slots: 10, opponent, so_far: { you, opponent: opp, games_left } as never },
  }, snapshot);
  const banked = { pts: 400, reb: 120, ast: 50, stl: 15, blk: 8, fg3m: 20, fgm: 150, fga: 320, ftm: 80, fta: 100 };
  test("turnovers is read as tov", () => {
    const a = nine({ ...banked, turnovers: 48 }, { ...banked, turnovers: 76 }).matchup!;
    const b = nine({ ...banked, tov: 48 }, { ...banked, tov: 76 }).matchup!;
    expect(a.so_far_counted).toBe(true);
    expect(a.category_status).toEqual(b.category_status);
  });
  test("an unknown key is named on the card and in warnings, and a missing stat says why the live score was not used", () => {
    const o = nine({ ...banked, tov: 48, threes: 2 }, { ...banked });
    expect(o.warnings.join(" ")).toContain("threes");
    expect(o.matchup!.card.notes).toContain("Live score: threes not recognised, ignored.");
    expect(o.matchup!.live_score).toBe("fresh-week");
    expect(o.matchup!.card.notes).toContain("Live score not used (missing tov (opponent)): the week starts from 0-0.");
  });
});
