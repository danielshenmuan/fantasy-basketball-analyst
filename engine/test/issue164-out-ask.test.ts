import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, type PlayerSeason, type Snapshot } from "../src";

/** Issue #164: a non-IL player tagged OUT is the user's call (asked once); Q plays; an IL-slot player never plays. */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const start = "2026-12-14", asOf = "2026-12-14";
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[new Date(Date.parse(start + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10)] = TEAMS.filter((_, k) => (i + k) % 2 === 0);
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${asOf}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const mine = rank.slice(20, 30), theirs = rank.slice(30, 40);
const run = (you: object[], opp: object[]) =>
  analyze({ league: { teams: 12, roster_spots: 13 }, roster: you as never, as_of: asOf, matchup: { week_start: start, weeks: 200, lineup_slots: 10, opponent: opp as never } }, snapshot).matchup!;
const base = (idx: number[]) => idx.map((i) => ({ name: nm(i) }));
const oppOut = (extra: object = {}) => theirs.map((i, k) => (k === 0 ? { name: nm(i), injury: "OUT", ...extra } : { name: nm(i) }));

describe("issue #164: ask about OUT players outside an IL slot", () => {
  test("a non-IL OUT player on either roster is listed in one question", () => {
    const m = run(mine.map((i, k) => (k === 0 ? { name: nm(i), injury: "O" } : { name: nm(i) })), oppOut());
    expect(m.out_players!.players.map((p) => [p.name, p.side, p.answer])).toEqual([[nm(mine[0]!), "you", "unanswered"], [nm(theirs[0]!), "opponent", "unanswered"]]);
    expect(m.out_players!.question).toContain(nm(mine[0]!));
    expect(m.out_players!.question).toContain(`${nm(theirs[0]!)} (them)`);
    expect(m.card.notes).toContain(m.out_players!.question!);
  });
  test("plays: true counts every game and the card says who was assumed", () => {
    const ask = run(base(mine), oppOut());
    const yes = run(base(mine), oppOut({ plays: true }));
    const no = run(base(mine), oppOut({ plays: false }));
    const g = (m: typeof ask) => m.rosters.opponent!.find((x) => x.name === nm(theirs[0]!))!.games;
    expect(g(yes)).toBeGreaterThan(0);
    expect(g(no)).toBe(0);
    expect(yes.out_players!.question).toBeUndefined();
    expect(yes.out_players!.lines[0]).toContain("counted as playing");
    expect(no.out_players!.lines[0]).toContain("counted out");
    expect(yes.card.notes!.some((n) => n.includes("counted as playing"))).toBe(true);
  });
  test("Q players are counted as playing with no question; IL slots are out with no question", () => {
    const q = run(base(mine), theirs.map((i, k) => (k === 0 ? { name: nm(i), injury: "Q" } : { name: nm(i) })));
    expect(q.out_players).toBeUndefined();
    expect(q.rosters.opponent!.find((x) => x.name === nm(theirs[0]!))!.games).toBeGreaterThan(0);
    const il = run(base(mine), theirs.map((i, k) => (k === 0 ? { name: nm(i), status: "IL", injury: "O" } : { name: nm(i) })));
    expect(il.out_players).toBeUndefined();
  });
});
