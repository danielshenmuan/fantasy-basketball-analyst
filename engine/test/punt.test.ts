import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";
import type { AnyAnalyzeOutput } from "../src/analyzeAny";
import type { RotoOutput } from "../src/analyzeRoto";

/**
 * Punt fit (issue #38): the user's stated punt categories, scored beside the overall numbers, which stay exactly as
 * they are. The punted categories count as lost for the user every week; per-category changes list the others only.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const ext = (a: PlayerSeason["averages"]) => ({
  ...a, fgm: a.fga * a.fg_pct, ftm: a.fta * a.ft_pct, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0,
});
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-24T06:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: ["HOU", "BOS", "DEN"][i % 3], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
};
const league = { teams: 12, roster_spots: 13 };
const roster = ["James Harden", "Josh Giddey", "Darius Garland", "Jayson Tatum", "Quentin Grimes", "Onyeka Okongwu", "Kevin Porter", "Gui Santos"].map((name) => ({ name }));
const common = { lineup_slots: 8, weeks: 1200 };
const give = [{ name: "Gui Santos" }], get = [{ name: "Nikola Jokic" }];
const other = [{ name: "Nikola Jokic" }, { name: "Jalen Williams" }, { name: "Herb Jones" }];
const candidates = [{ name: "Nikola Jokic" }, { name: "Herb Jones" }, { name: "Jalen Williams" }];
const strip = <T>(x: T): T => JSON.parse(JSON.stringify(x, (k, v) => (k === "punt_fit" ? undefined : v)));

describe("punt fit: standard nine categories", () => {
  const plain = analyze({ league, roster, trade: { ...common, give, get, other_roster: other } }, snapshot).trade!;
  const punted = analyze({ league, roster, trade: { ...common, give, get, other_roster: other, punt: ["FT%", "TO"] } }, snapshot).trade!;
  test("the overall numbers are exactly the same with or without a punt", () => {
    expect(strip(punted.you)).toEqual(plain.you!);
    expect(strip(punted.other_team)).toEqual(plain.other_team!);
    expect(plain.you!.punt_fit).toBeUndefined();
  });
  test("trade: punt fit beside the overall score, punted categories counted as lost, per-category changes for the others only", () => {
    const p = punted.you!.punt_fit!;
    expect(p.punted).toEqual(["FT%", "TO"]);
    expect(Number.isInteger(p.before_week_win_pct) && Number.isInteger(p.after_week_win_pct)).toBe(true);
    // Counting two categories as lost every week can only lower the win chance.
    expect(p.before_week_win_pct).toBeLessThanOrEqual(punted.you!.before_week_win_pct);
    expect(p.after_week_win_pct).toBeLessThanOrEqual(punted.you!.after_week_win_pct);
    expect(Object.keys(p.categories_delta_points).sort()).toEqual(["3PM", "AST", "BLK", "FG%", "PTS", "REB", "STL"]);
    for (const c of Object.keys(p.categories_delta_points)) expect(p.categories_delta_points[c]).toBe(punted.you!.categories_delta_points![c]!);
    expect(typeof p.delta_points).toBe("number");
    // The other team did not state a punt: their side is scored as usual only.
    expect(punted.other_team!.punt_fit).toBeUndefined();
    expect(punted.assumptions.join(" ")).toMatch(/you stated/i);
  });
  test("host names map to codes, and an unknown name is refused, naming it", () => {
    const t = analyze({ league, roster, trade: { ...common, give, get, punt: ["Free throw percentage", "Turnovers"] } }, snapshot).trade!;
    expect(t.you!.punt_fit!.punted).toEqual(["FT%", "TO"]);
    expect(() => analyze({ league, roster, trade: { ...common, give, get, punt: ["FT%", "Hustle", "Vibes"] } }, snapshot)).toThrow(/Hustle, Vibes/);
    expect(() => analyze({ league, roster, trade: { ...common, give, get, punt: ["Double-doubles"] } }, snapshot)).toThrow(/DD.*not one of this league's categories|Double-doubles/);
    expect(() => analyze({ league, roster, trade: { ...common, give, get, punt: ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO"] } }, snapshot)).toThrow(/every category/);
  });
  test("trade search: every offer carries punt fit for your side", () => {
    const s = analyze({ league, roster, trade: { ...common, search: true, top: 3, other_roster: other, punt: ["FT%"] } }, snapshot).trade!;
    const s0 = analyze({ league, roster, trade: { ...common, search: true, top: 3, other_roster: other } }, snapshot).trade!;
    expect(strip(s.offers)).toEqual(s0.offers!);
    for (const o of s.offers!) { expect(o.you.punt_fit!.punted).toEqual(["FT%"]); expect("FT%" in o.you.punt_fit!.categories_delta_points).toBe(false); }
  });
  test("waiver: same ranking, punt fit on each move and the baseline", () => {
    const w0 = analyze({ league, roster, waiver: { ...common, candidates, adds_left: 1 } }, snapshot).waiver!;
    const w = analyze({ league, roster, waiver: { ...common, candidates, adds_left: 1, punt: ["FT%", "TO"] } }, snapshot).waiver!;
    // The cards show punt fit, so they differ; every other field is the same.
    expect({ ...strip(w), assumptions: [], card: undefined, streaming_card: undefined }).toEqual({ ...w0, assumptions: [], card: undefined, streaming_card: undefined });
    expect(w.assumptions.join(" ")).toMatch(/stated strategy, not a finding/);
    expect(w.punt_fit!.punted).toEqual(["FT%", "TO"]);
    expect(w.punt_fit!.baseline_week_win_pct).toBeLessThanOrEqual(w.baseline_week_win_pct);
    expect(w.moves.length).toBeGreaterThan(0);
    for (const m of w.moves) {
      expect(Number.isInteger(m.punt_fit!.week_win_pct)).toBe(true);
      expect(Object.keys(m.punt_fit!.categories_delta_points)).not.toContain("TO");
      expect(m.punt_fit!.delta_points).toBeCloseTo(m.punt_fit!.week_win_pct - w.punt_fit!.baseline_week_win_pct, -1);
    }
    expect(typeof w.best_use_of_adds!.punt_fit!.week_win_pct).toBe("number");
  });
});

describe("punt fit: custom categories and points leagues", () => {
  const cats = ["Points", "Rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Turnovers", "Double-doubles", "Field goal percentage", "Free throw percentage", "Personal fouls"];
  test("a custom list: punt fit on its own categories; a category the league does not score is refused", () => {
    const run = (punt?: string[]) => (analyzeLeague({ league: { ...league, categories: cats }, roster, trade: { ...common, give, get, ...(punt ? { punt } : {}) } }, snapshot) as AnyAnalyzeOutput).trade!;
    const t0 = run(), t = run(["DD", "Personal fouls"]);
    expect(strip(t.you)).toEqual(t0.you!);
    expect(t.you!.punt_fit!.punted).toEqual(["DD", "PF"]);
    expect(Object.keys(t.you!.punt_fit!.categories_delta_points).length).toBe(9);
    expect(t.you!.punt_fit!.before_week_win_pct).toBeLessThanOrEqual(t.you!.before_week_win_pct);
    expect(() => run(["Offensive rebounds"])).toThrow(/OREB/);
  });
  test("a points league refuses a punt in plain words", () => {
    const scoring = { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 };
    expect(() => analyzeLeague({ league: { ...league, scoring }, roster, trade: { ...common, give, get, punt: ["TO"] } }, snapshot)).toThrow(/points league.*no categories to punt/i);
    expect(() => analyzeLeague({ league: { ...league, scoring }, roster, waiver: { ...common, candidates, punt: ["TO"] } }, snapshot)).toThrow(/points league/i);
  });
});

describe("punt fit: roto", () => {
  const TEAMS = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS"];
  const days: Record<string, string[]> = {};
  for (let d = Date.parse("2026-11-16T00:00:00Z"); d <= Date.parse("2027-04-11T00:00:00Z"); d += 86400000) {
    const k = Math.round((d - Date.parse("2026-11-16T00:00:00Z")) / 86400000);
    days[new Date(d).toISOString().slice(0, 10)] = TEAMS.filter((_, i) => (k + i) % 2 === 0);
  }
  const snap: Snapshot = { ...snapshot, generated_at: "2026-11-16T00:00:00Z", players: snapshot.players.map((p, i) => ({ ...p, team: TEAMS[i % TEAMS.length] })), schedule: { source: "test", days } };
  const byValue = [...fixture].sort((a, b) => b.averages.pts + b.averages.reb + b.averages.ast - (a.averages.pts + a.averages.reb + a.averages.ast));
  const S = 6;
  const rosters: string[][] = Array.from({ length: S }, () => []);
  byValue.slice(0, S * 10).forEach((p, i) => { const r = Math.floor(i / S), t = r % 2 === 0 ? i % S : S - 1 - (i % S); rosters[t]!.push(p.name); });
  const totalsOf = (names: string[]) => {
    const ps = names.map((n) => fixture.find((p) => p.name === n)!), sum = (f: (a: ReturnType<typeof ext>) => number) => ps.reduce((s, p) => s + 20 * f(ext(p.averages)), 0);
    return { Points: sum((a) => a.pts), Rebounds: sum((a) => a.reb), Assists: sum((a) => a.ast), Steals: sum((a) => a.stl), Blocks: sum((a) => a.blk), "3-pointers made": sum((a) => a.fg3m), Turnovers: sum((a) => a.turnovers), FGM: sum((a) => a.fgm), FGA: sum((a) => a.fga), FTM: sum((a) => a.ftm), FTA: sum((a) => a.fta) };
  };
  const input = (extra: Partial<AnalyzeInput>): AnalyzeInput => ({
    league: { teams: S, roster_spots: 11, format: "roto", standings: rosters.map((r, i) => ({ team: `Team ${i + 1}`, ...(i === 0 ? { me: true } : { roster: r.map((name) => ({ name })) }), totals: totalsOf(r) })) },
    roster: rosters[0]!.map((name) => ({ name })), seed: 3, roto: { sims: 400 }, ...extra,
  });
  const run = (i: AnalyzeInput) => analyzeLeague(i, snap) as RotoOutput;
  test("trade: roto points with the punted categories left out of your total, beside the overall numbers", () => {
    const t0 = run(input({ trade: { partner: "Team 2", give: [{ name: rosters[0]![0]! }], get: [{ name: rosters[1]![0]! }] } })).trade!;
    const t = run(input({ trade: { partner: "Team 2", give: [{ name: rosters[0]![0]! }], get: [{ name: rosters[1]![0]! }], punt: ["FT%", "TO"] } })).trade!;
    // The card shows the punt fit beside the same overall numbers.
    expect(strip({ ...t, card: { ...t.card!, punt: undefined } })).toEqual({ ...t0, card: { ...t0.card!, punt: undefined } });
    const p = t.you.punt_fit!;
    expect(p.punted).toEqual(["FT%", "TO"]);
    expect(p.expected_points_before).toBeLessThan(t.you.before.expected_points);
    expect(Object.keys(p.categories_delta).sort()).toEqual(["3PM", "AST", "BLK", "FG%", "PTS", "REB", "STL"]);
    const left = t.you.delta_expected_points - t.you.categories_delta["FT%"]! - t.you.categories_delta.TO!;
    expect(p.delta_expected_points).toBeCloseTo(left, 1);
  });
  test("waiver: punt fit on each move and the baseline; an unknown name is refused", () => {
    const cands = [{ name: byValue[S * 10 + 5]!.name }, { name: byValue[S * 10 + 40]!.name }];
    const w = run(input({ waiver: { candidates: cands, punt: ["TO"] } })).waiver!;
    expect(w.punt_fit!.punted).toEqual(["TO"]);
    expect(w.punt_fit!.baseline_expected_points).toBeLessThan(w.baseline.expected_points);
    for (const m of w.moves) expect(m.punt_fit!.delta_expected_points).toBeCloseTo(m.delta_expected_points - m.categories_delta.TO!, 1);
    expect(() => run(input({ waiver: { candidates: cands, punt: ["Hustle"] } }))).toThrow(/Hustle/);
  });
});
