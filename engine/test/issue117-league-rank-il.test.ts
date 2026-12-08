import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague as analyze, type AnalyzeOutput, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderTeamCheckCard } from "../src/card";

/**
 * Issue #117: the league rank (#99) counts injured players from the day they are back, with the ramp-up, for you and every
 * leaguemate: a return date given is used; with none, the outlook's default (back next week) and the card names who and when;
 * out for the season is never counted.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const MON = "2026-12-07", TUE = "2026-12-08";
const days: Record<string, string[]> = {};
for (let i = 0; i < 28; i++) {
  const k = i % 7;
  days[addDays(MON, i)] = TEAMS.filter((t) => (t === "MIA" ? k < 3 : t === "PHX" ? k >= 3 : t === "BOS" || t === "NYK" ? k % 2 === 0 : k % 2 === 1));
}
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: `${MON}T12:00:00Z`, reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const N = 14, SPOTS = 13;
const order = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const draft = Array.from({ length: N }, (_, slot) => Array.from({ length: SPOTS }, (_, r) => order[r * N + (r % 2 === 0 ? slot : N - 1 - slot)]!).map((i) => ({ name: fixture[i]!.name })));
type R = { name: string; status?: "IL" | "active"; injury?: string; return_date?: string };
const mates = (skip: number, edit?: (r: R[], i: number) => R[]) => draft.flatMap((r, i) => (i === skip ? [] : [{ team: `Team ${i + 1}`, roster: edit ? edit(r, i) : r }]));
const check = (roster: R[], others = mates(6), lock: "daily" | "weekly" = "daily") =>
  analyze({ league: { teams: N, roster_spots: SPOTS, format: "h2h_each_category", lineup_lock: lock }, roster, as_of: TUE, team_name: "Mine", matchup: { lineup_slots: 10, weeks: 1000 }, league_rosters: others }, snapshot) as AnalyzeOutput;
// Your 4 best players on IL, 4 bench players added so the active roster stays full (as a real team would).
const extra = order.slice(N * SPOTS, N * SPOTS + 4).map((i) => ({ name: fixture[i]!.name }));
const withIL = (il: Omit<R, "name">): R[] => [...draft[6]!.slice(0, 4).map((r) => ({ ...r, status: "IL" as const, ...il })), ...draft[6]!.slice(4), ...extra];
const cat = (o: AnalyzeOutput, c: string) => o.league_rank!.categories.find((x) => x.category === c)!;

describe("issue #117: league rank counts injured players from their return", () => {
  test("a return date moves PTS/REB and the headline above never counting them; the card says who and when", () => {
    const never = check(withIL({ injury: "Out for season" }));
    const dated = check(withIL({ return_date: "2026-12-10" }));
    for (const c of ["PTS", "REB"]) {
      expect(cat(dated, c).you).toBeGreaterThan(cat(never, c).you);
      expect(cat(dated, c).rank!).toBeLessThanOrEqual(cat(never, c).rank!);
    }
    expect(cat(dated, "REB").rank!).toBeLessThan(cat(never, "REB").rank!);
    expect(dated.league_rank!.headline.rank!).toBeLessThan(never.league_rank!.headline.rank!);
    expect(dated.league_rank!.headline.expected_categories!).toBeGreaterThan(never.league_rank!.headline.expected_categories!);
    // Out for the season: never counted, named.
    expect(never.league_rank!.out_for_season!.length).toBe(4);
    expect(never.team_card!.notes.join(" ")).toContain("Out for the season, not counted");
    // Dates given: named with the day, and the player's own note no longer says "not counted".
    const lr = dated.league_rank!;
    expect(lr.back_from_il!.map((x) => x.date)).toEqual(Array(4).fill("2026-12-10"));
    expect(lr.back_from_il!.every((x) => x.source === "given")).toBe(true);
    expect(dated.team_card!.notes[0]).toContain("Dec 10 (return dates given)");
    const p = dated.players.find((x) => x.name === draft[6]![0]!.name)!;
    expect(p.note).toContain("league rank counts him from Dec 10");
    expect(renderTeamCheckCard(dated.team_card!)).toContain("Dec 10");
  }, 60000);

  test("no return date: assumed back next week (as the outlook), the card names your players and the day", () => {
    const o = check(withIL({}));
    const lr = o.league_rank!;
    expect(lr.back_from_il!.every((x) => x.source === "assumed" && x.date === "2026-12-14")).toBe(true);
    const note = o.team_card!.notes[0]!;
    expect(note).toContain("assumed back next week, Dec 14");
    for (const r of draft[6]!.slice(0, 4)) expect(note).toContain(r.name);
    // Later than a Dec 10 return, sooner than never.
    const never = check(withIL({ injury: "OFS" })), dated = check(withIL({ return_date: "2026-12-10" }));
    expect(cat(o, "PTS").you).toBeGreaterThan(cat(never, "PTS").you);
    expect(cat(o, "PTS").you).toBeLessThan(cat(dated, "PTS").you);
  }, 60000);

  test("leaguemates' injured players count from their return too", () => {
    const hurt = (r: R[], i: number): R[] => (i === 0 ? r.map((x, j) => (j < 3 ? { ...x, status: "IL" as const, injury: "OUT" } : x)) : r);
    const season = (r: R[], i: number): R[] => (i === 0 ? r.map((x, j) => (j < 3 ? { ...x, status: "IL" as const, injury: "Out for season" } : x)) : r);
    const a = check(draft[6]!, mates(6, hurt)).league_rank!, b = check(draft[6]!, mates(6, season)).league_rank!;
    const v = (x: typeof a) => x.table!.find((t) => t.team === "Team 1")!.value;
    expect(v(a)).toBeGreaterThan(v(b));
    expect(a.leaguemates_assumed_back).toBe(3);
    expect(a.il_note).toContain("3 injured leaguemate players with no return date are assumed back next week too");
  }, 60000);

  test("weekly lock: a player back mid-horizon counts from his week", () => {
    const never = check(withIL({ injury: "OFS" }), mates(6), "weekly"), dated = check(withIL({ return_date: "2026-12-21" }), mates(6), "weekly");
    expect(cat(dated, "PTS").you).toBeGreaterThan(cat(never, "PTS").you);
    expect(dated.league_rank!.back_from_il!.length).toBe(4);
  }, 60000);

  test("no injured players: unchanged output fields", () => {
    const o = check(draft[6]!);
    expect(o.league_rank!.back_from_il).toBeUndefined();
    expect(o.league_rank!.il_note).toBeUndefined();
  }, 60000);
});
