import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyzeLeague, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";
import type { RotoOutput } from "../src/analyzeRoto";
import { renderRotoTradeCard, renderRotoWaiverCard, renderRotoStandingsCard } from "../src";

const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS"];
const ext = (a: PlayerSeason["averages"]) => ({ ...a, fgm: a.fga * a.fg_pct, ftm: a.fta * a.ft_pct, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.05, td_rate: 0.002 });
// every team plays on days 0,2,4 of each week, shifted by team: a real, regular schedule from 2026-11-16 to 2027-04-11
const days: Record<string, string[]> = {};
for (let d = Date.parse("2026-11-16T00:00:00Z"); d <= Date.parse("2027-04-11T00:00:00Z"); d += 86400000) {
  const date = new Date(d).toISOString().slice(0, 10), k = Math.round((d - Date.parse("2026-11-16T00:00:00Z")) / 86400000);
  days[date] = TEAMS.filter((_, i) => (k + i) % 2 === 0);
}
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-16T00:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const byValue = [...fixture].sort((a, b) => b.averages.pts + b.averages.reb + b.averages.ast - (a.averages.pts + a.averages.reb + a.averages.ast));
const S = 6;
const rosters: string[][] = Array.from({ length: S }, () => []);
byValue.slice(0, S * 10).forEach((p, i) => { const r = Math.floor(i / S), t = r % 2 === 0 ? i % S : S - 1 - (i % S); rosters[t]!.push(p.name); });
const NINE = ["Points", "Rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Field goal percentage", "Free throw percentage", "Turnovers"];
// 20 games so far at each player's own pace
const totalsOf = (names: string[], exact: boolean) => {
  const ps = names.map((n) => fixture.find((p) => p.name === n)!), sum = (f: (a: ReturnType<typeof ext>) => number) => ps.reduce((s, p) => s + 20 * f(ext(p.averages)), 0);
  const fgm = sum((a) => a.fgm), fga = sum((a) => a.fga), ftm = sum((a) => a.ftm), fta = sum((a) => a.fta);
  return { Points: sum((a) => a.pts), Rebounds: sum((a) => a.reb), Assists: sum((a) => a.ast), Steals: sum((a) => a.stl), Blocks: sum((a) => a.blk), "3-pointers made": sum((a) => a.fg3m), Turnovers: sum((a) => a.turnovers),
    ...(exact ? { FGM: fgm, FGA: fga, FTM: ftm, FTA: fta } : { "FG%": fgm / fga, "FT%": ftm / fta }) };
};
const input = (exact = true, extra: Partial<AnalyzeInput> = {}): AnalyzeInput => ({
  league: { teams: S, roster_spots: 11, format: "roto", categories: NINE, standings: rosters.map((r, i) => ({ team: `Team ${i + 1}`, ...(i === 0 ? { me: true } : { roster: r.map((name) => ({ name })) }), totals: totalsOf(r, exact) })) },
  roster: rosters[0]!.map((name) => ({ name })), seed: 3, roto: { sims: 600 }, ...extra,
});
const run = (i: AnalyzeInput) => analyzeLeague(i, snapshot) as RotoOutput;
const pool = byValue.slice(S * 10, S * 10 + 30).map((p) => ({ name: p.name }));
const star = rosters[1]![0]!;

describe("roto trade card", () => {
  const o = run(input(true, { team_name: "Glass <Cleaners>", trade: { partner: "Team 2", give: [{ name: rosters[0]![2]! }], get: [{ name: rosters[1]![1]! }] } } as never));
  const t = o.trade!, c = t.card!;

  test("headline, place, finish chances and the other team are the engine's own numbers", () => {
    expect(c.kind).toBe("roto-trade");
    expect(c.header).toEqual({ partner: "Team 2", teams: S, categories: 9, give: [rosters[0]![2]!], get: [rosters[1]![1]!] });
    expect(c.headline).toEqual({ delta_expected_points: t.you.delta_expected_points, before: t.you.before.expected_points, after: t.you.after.expected_points });
    expect(c.place).toEqual({ before: t.you.before.expected_place, after: t.you.after.expected_place });
    expect(c.first).toEqual({ before: t.you.before.first_pct, after: t.you.after.first_pct });
    expect(c.top).toEqual({ n: o.basis.top, before: t.you.before.top_pct, after: t.you.after.top_pct });
    expect(c.partner_delta_expected_points).toBe(t.partner_side.delta_expected_points);
    expect(c.punt).toBeUndefined();
  });

  test("one diverging bar per category, in the league's order, the change in expected roto points", () => {
    expect(c.categories.map((x) => x.name)).toEqual(o.categories_used);
    for (const x of c.categories) expect(x.delta).toBe(t.you.categories_delta[x.name]!);
  });

  test("a stated punt adds the punt fit in roto points", () => {
    const p = run(input(true, { trade: { partner: "Team 2", give: [{ name: rosters[0]![2]! }], get: [{ name: rosters[1]![1]! }], punt: ["FT%"] } } as never)).trade!;
    expect(p.card!.punt).toEqual({ punted: ["FT%"], before: p.you.punt_fit!.expected_points_before, after: p.you.punt_fit!.expected_points_after, delta_expected_points: p.you.punt_fit!.delta_expected_points });
    expect(renderRotoTradeCard(p.card!)).toContain("With your stated punt (FT%)");
  });

  test("render: escaped, headline and bars, no footer, no Fantasy Value, no gradients or shadows", () => {
    const html = renderRotoTradeCard(c);
    expect(html.startsWith('<div class="fa-card"><style>')).toBe(true);
    expect(html).toContain("roto points");
    expect(html).toContain(`Expected place out of ${S}`);
    expect(html.match(/class="fa-div"/g)!.length).toBe(9);
    expect(html).not.toMatch(/<script|gradient|box-shadow|text-shadow|https?:/);
    expect(html.toLowerCase()).not.toMatch(/fantasy value|simulat|seed|source|snapshot|footer/);
  });
});

describe("roto waiver card", () => {
  const o = run(input(true, { team_name: "Glass Cleaners", waiver: { candidates: [{ name: star }, ...pool.slice(0, 8)], top: 9 } } as never));
  const w = o.waiver!, c = w.card!;

  test("baseline and rows are the engine's own, in its order, only moves that raise expected roto points, at most six", () => {
    expect(c.kind).toBe("roto-waiver");
    expect(c.header).toEqual({ team: "Glass Cleaners", categories: 9 });
    expect(c.baseline).toEqual({ ...w.baseline, top: o.basis.top });
    const helping = w.moves.filter((m) => m.delta_expected_points > 0);
    expect(c.rows.length).toBe(Math.min(6, helping.length));
    expect(c.rows[0]!.add).toBe(star);
    for (const [i, r] of c.rows.entries()) {
      const m = helping[i]!;
      expect(r).toMatchObject({ add: m.add, drop: m.drop, delta_expected_points: m.delta_expected_points, delta_first_pct: m.delta_first_pct, delta_top_pct: m.delta_top_pct });
      for (const x of r.categories) expect(x.delta).toBe(m.categories_delta[x.name]!);
      expect(r.categories.length).toBeLessThanOrEqual(2);
    }
    expect(c.more).toBe(Math.max(0, helping.length - c.rows.length));
    if (w.moves.length > helping.length) expect(c.left_out).toMatch(/adds nothing/);
  });

  test("no move helps: the card says so, with no list", () => {
    // A full roster (no open spot) and the weakest players in the data as candidates.
    const full = input(true, { waiver: { candidates: byValue.slice(-6).map((p) => ({ name: p.name })) } } as never);
    full.league = { ...full.league, roster_spots: 10 };
    const n = run(full).waiver!;
    expect(n.none_improve).toBe(true);
    expect(n.card!.none).toBe("No pickup raises your expected roto points.");
    const html = renderRotoWaiverCard(n.card!);
    expect(html).toContain("No pickup raises your expected roto points.");
    expect(html).not.toContain(`class="fa-wrow"`);
  });

  test("render: ranked list with bars, escaped, no footer, no Fantasy Value", () => {
    const html = renderRotoWaiverCard(c);
    expect(html.match(/class="fa-wrow"/g)!.length).toBe(c.rows.length);
    expect(html).toContain(`Add ${star.replace(/'/g, "&#39;")}`);
    expect(html).not.toMatch(/<script|gradient|box-shadow|text-shadow|https?:/);
    expect(html.toLowerCase()).not.toMatch(/fantasy value|simulat|seed|source|snapshot|footer/);
  });
});

describe("roto standings card", () => {
  const o = run(input(true));
  const c = o.standings_card!;
  test("one row per team, sorted by expected place, each with the engine's own numbers", () => {
    expect(c.kind).toBe("roto-standings");
    expect(c.rows.length).toBe(S);
    expect(c.rows.map((r) => r.expected_place)).toEqual([...c.rows.map((r) => r.expected_place)].sort((a, b) => a - b));
    for (const r of c.rows) {
      const t = o.team_check.table.find((x) => x.team === r.team)!;
      expect(r).toEqual({ team: t.team, me: t.team === o.team_check.team, current_points: t.current_points, expected_points: t.expected_points, expected_place: t.expected_place, first_pct: t.first_pct, top_pct: t.top_pct });
    }
    expect(c.header).toEqual({ teams: S, categories: 9, top: o.basis.top });
    expect(c.max_points).toBe(S * 9);
  });
  test("the user's team is the one highlighted row", () => {
    expect(c.rows.filter((r) => r.me).map((r) => r.team)).toEqual([o.team_check.team]);
    const html = renderRotoStandingsCard(c);
    expect(html.match(/class="fa-t fa-me"/g)!.length).toBe(1);
  });
  test("render: a bar per team for expected points, no footer, no Fantasy Value, no gradients or shadows", () => {
    const html = renderRotoStandingsCard(c);
    expect(html.match(/class="fa-track"/g)!.length).toBe(S);
    for (const r of c.rows) expect(html).toContain(`${r.first_pct.toFixed(1)}%`);
    const body = html.replace(/<style>.*?<\/style>/s, "").toLowerCase();
    for (const w of ["simulat", "seed", "source", "measured", "fantasy value", "sims"]) expect(body).not.toContain(w);
    expect(html).not.toMatch(/gradient|box-shadow/);
  });
  test("estimated shooting totals are a note, as on the other roto cards", () => {
    expect(run(input(false)).standings_card!.notes).toEqual(["Shooting totals so far are estimated from the league's percentages."]);
  });
});
