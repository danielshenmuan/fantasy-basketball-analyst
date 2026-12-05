import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import {
  analyzeLeague, buildTeamCheckCard, renderTeamCheckCard, CATEGORIES,
  type AnalyzeInput, type AnalyzeOutput, type AnyAnalyzeOutput, type PlayerSeason, type Snapshot,
} from "../src";
import type { RotoOutput } from "../src/analyzeRoto";

const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const ext = (a: PlayerSeason["averages"]) => ({ ...a, fgm: a.fga * a.fg_pct, ftm: a.fta * a.ft_pct, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.05, td_rate: 0.002 });
// Every team plays every other day from 2026-11-23 to the end of the regular season.
const days: Record<string, string[]> = {};
for (let d = Date.parse("2026-11-23T00:00:00Z"), k = 0; d <= Date.parse("2027-04-11T00:00:00Z"); d += 86400000, k++)
  days[new Date(d).toISOString().slice(0, 10)] = TEAMS.filter((_, i) => (k + i) % 2 === 0);
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const nm = (i: number) => fixture[i]!.name;
const roster = rank.slice(10, 23).map((i, k) => (k === 12 ? { name: nm(i), status: "IL" } : { name: nm(i) }));
const league = { teams: 12, roster_spots: 13, format: "h2h_one_win" as const };
const base = { roster, leagues: 80, matchup: { weeks: 1500, lineup_slots: 10 } };

describe("team-check card: nine categories", () => {
  const o = analyzeLeague({ league, ...base, team_name: "Splash <Bros>" }, snapshot) as AnalyzeOutput;
  const c = o.team_card!;

  test("header: team name as given, format pill", () => {
    expect(c.kind).toBe("team-check");
    expect(c.header).toEqual({ team: "Splash <Bros>", format: "9 categories" });
  });

  test("headline is the typical-week win chance from the matchup output", () => {
    expect(c.headline).toEqual({ kind: "win", label: "chance to win a typical week", win_pct: o.matchup!.week_win_pct });
  });

  test("one row per category in the league's order (not by strength), band and percentile from the ranking", () => {
    expect(c.rows.map((r) => r.name)).toEqual([...CATEGORIES]);
    for (const r of c.rows) {
      const x = o.ranking.find((k) => k.category === r.name)!;
      expect(r.band).toBe(x.band);
      expect(r.bar_pct).toBe(x.percentile);
      expect(r.value).toMatch(new RegExp(`^${x.percentile}(st|nd|rd|th)$`));
    }
  });

  test("notes: no IL footer and nothing about how it was measured (#53)", () => {
    expect(c.notes).toEqual([]);
    const all = JSON.stringify(c);
    for (const w of ["simulated weeks", "snapshot", "generated", "seed", "source"]) expect(all).not.toContain(w);
  });

  test("no Fantasy Value on the card", () => {
    expect(JSON.stringify(c).toLowerCase()).not.toContain("fantasy value");
    expect(renderTeamCheckCard(c).toLowerCase()).not.toContain("fantasy value");
  });

  test("names that were not read stay at the top of the notes", () => {
    const w = analyzeLeague({ league, ...base, roster: [...roster.slice(0, 12), { name: "Zzyzx Qwerty" }] }, snapshot) as AnalyzeOutput;
    expect(w.warnings.length).toBeGreaterThan(0);
    expect(w.team_card!.notes.slice(0, w.warnings.length)).toEqual(w.warnings);
    expect(w.team_card!.header.team).toBe("Your team");
  });

  test("rendered: self-contained fragment, escaped labels, one row per category, CSS variables only", () => {
    const html = renderTeamCheckCard(c);
    expect(html.startsWith('<div class="fa-card"><style>')).toBe(true);
    expect(html).toContain("Splash &lt;Bros&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/gradient|box-shadow|text-shadow/);
    expect((html.match(/class="fa-track"/g) ?? []).length).toBe(9);
    expect(html).toContain(`${c.headline!.kind === "win" ? c.headline!.win_pct : ""}%`);
    const weights = [...html.matchAll(/font-weight:(\d+)/g)].map((m) => m[1]);
    expect(new Set(weights)).toEqual(new Set(["400", "500"]));
  });

  test("issue #86: no band words in the category rows; the bar keeps its band colour and the percentile stays", () => {
    const html = renderTeamCheckCard(c);
    const rows = html.slice(html.indexOf('<div class="fa-rows fa-team">'));
    expect(rows).not.toMatch(/\b(elite|strong|neutral|weak)\b/i);
    expect(html).not.toContain("fa-band");
    for (const r of c.rows) {
      expect(r.band).toMatch(/^(elite|strong|neutral|weak)$/);
      expect(rows).toContain(`<span>${r.name}</span><div class="fa-track"><div class="fa-fill fa-${r.band === "neutral" ? "even" : r.band === "weak" ? "loss" : "win"}" style="width:${r.bar_pct}%"></div></div><span class="fa-pct">${r.value}</span>`);
    }
  });

  test("without a weekly simulation there is no headline, the rows stay", () => {
    const n = analyzeLeague({ league, roster, leagues: 80 }, snapshot) as AnalyzeOutput;
    expect(n.team_card!.headline).toBeUndefined();
    expect(n.team_card!.rows).toHaveLength(9);
  });
});

describe("team-check card: custom categories and points", () => {
  test("custom list: rows in the league's own order, pill counts the categories", () => {
    const o = analyzeLeague({ league: { ...league, categories: ["Points", "Rebounds", "Assists", "Double-doubles", "Steals", "Blocks", "3-pointers made", "Field goal percentage", "Free throw percentage", "Turnovers"] }, ...base }, snapshot) as AnyAnalyzeOutput;
    const c = o.team_card!;
    expect(c.header.format).toBe("10 categories");
    expect(c.rows.map((r) => r.name)).toEqual(o.categories_used);
    expect(c.headline).toMatchObject({ kind: "win", win_pct: o.matchup!.week_win_pct });
  });

  test("points: expected week points against a typical team, the points percentile, settings not counted", () => {
    const o = analyzeLeague({ league: { ...league, scoring: { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1, "Technical fouls": -2 } }, ...base }, snapshot) as AnyAnalyzeOutput;
    const c = o.team_card!;
    expect(c.header.format).toBe("points");
    expect(c.headline).toMatchObject({ kind: "win", label: "chance to win a typical week", win_pct: o.matchup!.week_win_pct });
    expect(c.expected_points).toEqual({ ...o.matchup!.expected_points!, opponent_label: "typical team" });
    expect(c.rows).toEqual([{ name: "Week points", band: o.points!.band, bar_pct: o.points!.percentile, value: expect.stringMatching(new RegExp(`^${o.points!.percentile}`)) }]);
    expect(c.notes).toContain("Not counted: Technical fouls.");
    expect(renderTeamCheckCard(c)).toContain("Typical team");
  });
});

describe("team-check card: roto", () => {
  const S = 6;
  const NINE = ["Points", "Rebounds", "Assists", "Steals", "Blocks", "3-pointers made", "Field goal percentage", "Free throw percentage", "Turnovers"];
  const rosters: string[][] = Array.from({ length: S }, () => []);
  rank.slice(0, S * 10).forEach((p, i) => { const r = Math.floor(i / S), t = r % 2 === 0 ? i % S : S - 1 - (i % S); rosters[t]!.push(nm(p)); });
  const totalsOf = (names: string[]) => {
    const ps = names.map((n) => fixture.find((p) => p.name === n)!), sum = (f: (a: ReturnType<typeof ext>) => number) => ps.reduce((s, p) => s + 20 * f(ext(p.averages)), 0);
    return { Points: sum((a) => a.pts), Rebounds: sum((a) => a.reb), Assists: sum((a) => a.ast), Steals: sum((a) => a.stl), Blocks: sum((a) => a.blk), "3-pointers made": sum((a) => a.fg3m), Turnovers: sum((a) => a.turnovers),
      FGM: sum((a) => a.fgm), FGA: sum((a) => a.fga), FTM: sum((a) => a.ftm), FTA: sum((a) => a.fta) };
  };
  const input: AnalyzeInput = {
    league: { teams: S, roster_spots: 11, format: "roto", categories: NINE, standings: rosters.map((r, i) => ({ team: `Team ${i + 1}`, ...(i === 0 ? { me: true } : { roster: r.map((name) => ({ name })) }), totals: totalsOf(r) })) },
    roster: rosters[0]!.map((name) => ({ name })), seed: 3, roto: { sims: 400 },
  };
  const o = analyzeLeague(input, snapshot) as RotoOutput;
  const c = o.team_card!;

  test("header: the standings' team name, roto pill", () => {
    expect(c.header).toEqual({ team: "Team 1", format: "roto" });
  });

  test("headline: expected place, roto points now and expected, first and top chances", () => {
    const t = o.team_check;
    expect(c.headline).toEqual({ kind: "place", label: "expected finish", place: t.expected_place, teams: S, expected_points: t.expected_points, current_points: t.current_points, first_pct: t.first_pct, top_pct: t.top_pct, top: o.basis.top });
  });

  test("rows: expected roto points per category in the league's order, with the band", () => {
    expect(c.rows.map((r) => r.name)).toEqual(o.categories_used);
    for (const r of c.rows) {
      const x = o.team_check.categories.find((k) => k.category === r.name)!;
      expect(r.band).toBe(x.band);
      expect(Number(r.value)).toBe(x.expected_points);
      expect(r.bar_pct).toBe(Math.round((x.expected_points / S) * 100));
    }
    expect(renderTeamCheckCard(c)).toContain(`Expected place out of ${S} teams`);
  });

  test("the card is rebuilt the same from the output alone", () => {
    expect(buildTeamCheckCard({ ...o, team_card: undefined })).toEqual(c);
  });
});
