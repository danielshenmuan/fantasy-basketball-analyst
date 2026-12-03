import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, renderLineupCard, type AnyAnalyzeOutput, type LineupCard, type PlayerSeason, type Snapshot } from "../src";

const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => new Date(Date.UTC(2026, 10, 23 + n)).toISOString().slice(0, 10);
const days: Record<string, string[]> = {};
// Week of Nov 23: every team plays Mon, Wed, Fri; PHX also Sat and Sun. Next week: Mon, Wed, Fri only.
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => [0, 2, 4].includes(i) || (t === "PHX" && i >= 5));
for (let i = 7; i < 14; i++) days[day(i)] = TEAMS.filter(() => [0, 2, 4].includes(i - 7));
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const league = { teams: 12, roster_spots: 13, lineup_lock: "daily" as const };
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(10, 23).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(24, 37).map((i) => ({ name: nm(i) }));
const matchup = { weeks: 600, lineup_slots: 10, opponent, opponent_name: "Splash Bros", week_label: "Week 6" };

describe("daily lineup card", () => {
  const m = analyze({ league, roster, team_name: "Downtown <Splash>", matchup: { ...matchup, daily: {} } }, snapshot).matchup!;
  const d = m.daily!, c = m.lineup_card!;

  test("one column per day left, one row per player in roster order, cells from the engine's lineup grid", () => {
    expect(c.kind).toBe("lineup");
    expect(c.days.map((x) => x.date)).toEqual(d.days);
    expect(c.days.map((x) => x.weekday)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(c.rows.map((r) => r.name)).toEqual(d.lineup_grid.players.map((p) => p.name));
    expect(c.rows.length).toBe(roster.length);
    for (const [i, r] of c.rows.entries()) expect(r.cells.map((x) => x.state)).toEqual(d.lineup_grid.players[i]!.cells.map((x) => x.state));
    expect(c.header).toEqual({ team: "Downtown <Splash>", first: day(0), last: day(6), week_label: "Week 6", slots: "10 counted slots" });
  });

  test("bottom row: counted per day equals the matchup card's day strip, never more than the slots", () => {
    const strip = new Map(m.card.days.map((x) => [x.date, x.you]));
    expect(c.counted_by_day).toEqual(c.days.map((x) => strip.get(x.date)!));
    expect(c.counted_by_day.every((n) => n <= 10)).toBe(true);
    expect(c.counted_total).toBe(m.card.games_left.you);
    expect(c.counted_by_day[1]).toBe(0); // nobody plays Tuesday
  });

  test("the grid matches lineup_by_day: counted = the day's starters, not counted = benched with a game", () => {
    for (const [i, lb] of d.lineup_by_day.entries()) {
      const counted = d.lineup_grid.players.filter((p) => p.cells[i]!.state === "counted").map((p) => p.name).sort();
      const bench = d.lineup_grid.players.filter((p) => p.cells[i]!.state === "not_counted").map((p) => p.name).sort();
      expect(counted).toEqual(lb.starters.map((s) => s.name).sort());
      expect(bench).toEqual([...lb.bench_with_game].sort());
    }
    // A Monday with 13 players on six teams playing and 10 slots leaves someone with a game uncounted.
    expect(c.rows.some((r) => r.cells[0]!.state === "not_counted")).toBe(true);
    expect(c.legend).toContain("not_counted");
  });

  test("out: a player on IL or under a scenario is out on his team's game days, no game otherwise", () => {
    const hurt = roster.map((r, i) => (i === 0 ? { ...r, status: "IL" } : r));
    const o = analyze({ league, roster: hurt, matchup: { ...matchup, scenarios: [{ name: roster[1]!.name, out_until: day(2) }], daily: {} } }, snapshot).matchup!;
    const g = o.lineup_card!;
    const team = snapshot.players.find((p) => p.name === roster[0]!.name)!.team!;
    expect(g.rows[0]!.cells.map((x) => x.state)).toEqual(d.days.map((x) => (days[x]!.includes(team) ? "out" : "no_game")));
    expect(g.rows[1]!.cells.slice(0, 3).map((x) => x.state)).toEqual(["out", "no_game", "out"]);
    expect(g.rows[1]!.cells[4]!.state).not.toBe("out");
    expect(g.legend).toContain("out");
  });

  test("a lineup set on the site: its players are marked, counted only when they play; games as set vs best from set_vs_best", () => {
    const starters = roster.slice(0, 10).map((r) => r.name);
    const o = analyze({ league, roster, matchup: { ...matchup, daily: { set_lineup: [{ date: day(0), starters }, { date: day(5), starters }] } } }, snapshot).matchup!;
    const g = o.lineup_card!;
    for (const [i, r] of g.rows.entries()) {
      expect(Boolean(r.cells[0]!.set)).toBe(i < 10);
      if (!r.cells[0]!.set) expect(r.cells[0]!.state).not.toBe("counted");
      expect(r.cells[1]!.set).toBeUndefined();
    }
    expect(g.legend).toContain("set");
    expect(g.set_vs_best).toEqual({ games_as_set: o.daily!.set_vs_best!.you.games_as_set, games_best: o.daily!.set_vs_best!.you.games_best });
  });

  test("named slots: each counted cell carries the slot the engine placed him in", () => {
    const slots = ["PG", "SG", "G", "SF", "PF", "F", "C", "UTIL", "UTIL", "UTIL"];
    const pos = ["PG", "SG", "SF", "PF", "C"];
    const o = analyzeLeague({ league: { ...league, slots }, roster: roster.map((r, i) => ({ ...r, positions: pos[i % 5] })), matchup: { weeks: 300, daily: {} } }, snapshot) as AnyAnalyzeOutput;
    const g = o.matchup!.lineup_card!;
    expect(g.header.slots).toBe(slots.join(" "));
    const lb = o.matchup!.daily!.lineup_by_day[0]!;
    for (const s of lb.starters) expect(g.rows.find((r) => r.name === s.name)!.cells[0]!.slot).toBe(s.slot);
  });

  test("a two-week matchup period gives 14 columns in one compressed grid; the bottom row still matches the day strip", () => {
    const o = analyze({ league, roster, matchup: { ...matchup, period_end: day(13), daily: {} } }, snapshot).matchup!;
    const g = o.lineup_card!;
    expect(g.days.length).toBe(14);
    expect(g.counted_by_day).toEqual(o.card.days.map((x) => x.you));
    const html = renderLineupCard(g);
    expect(html.match(/class="fa-grid"/g)!.length).toBe(1);
    expect(html).toContain("repeat(14,minmax(0,1fr))");
  });

  test("a longer period wraps into blocks of seven days", () => {
    const g: LineupCard = { ...c, days: Array.from({ length: 21 }, (_, i) => ({ ...c.days[i % 7]!, day: i + 1 })), rows: c.rows.map((r) => ({ ...r, cells: [...r.cells, ...r.cells, ...r.cells] })), counted_by_day: [...c.counted_by_day, ...c.counted_by_day, ...c.counted_by_day] };
    expect(renderLineupCard(g).match(/class="fa-grid"/g)!.length).toBe(3);
  });

  test("forced starts and benches: the grid stays the plain best lineup, and says so", () => {
    const o = analyze({ league, roster, matchup: { ...matchup, daily: { bench: [{ name: roster[0]!.name }] } } }, snapshot).matchup!;
    expect(o.daily!.lineup_grid).toEqual(d.lineup_grid);
    expect(o.lineup_card!.notes.join(" ")).toMatch(/not applied here/);
  });

  test("no lineup card without a daily section", () => {
    expect(analyze({ league, roster, matchup }, snapshot).matchup!.lineup_card).toBeUndefined();
  });

  test("render: self-contained, escaped, legend, no footer, no Fantasy Value, CSS variables, no gradients or shadows", () => {
    const html = renderLineupCard(c);
    expect(html.startsWith('<div class="fa-card fa-wide"><style>')).toBe(true);
    expect(html).toContain("Downtown &lt;Splash&gt;");
    expect(html).not.toContain("<Splash>");
    expect(html).toContain("Counted</span>");
    expect(html).toContain("Plays, not counted");
    expect(html).toContain("max-width:680px");
    expect(html).not.toMatch(/<script|gradient|box-shadow|text-shadow|https?:/);
    expect(html.toLowerCase()).not.toMatch(/fantasy value|simulat|seed|source|snapshot|footer/);
    for (const n of c.counted_by_day) expect(html).toContain(`<span class="fa-gtot">${n}</span>`);
    expect(html).toContain(`<b>${c.counted_total}</b>`);
    const weights = [...html.matchAll(/font-weight:(\d+)/g)].map((x) => x[1]);
    expect(new Set(weights).size).toBeLessThanOrEqual(2);
  });
});
