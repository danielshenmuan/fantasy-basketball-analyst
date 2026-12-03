import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import {
  analyze, analyzeLeague, buildMatchupCard, renderMatchupCard, likelyScore, toneOf, CATEGORIES,
  type AnyAnalyzeOutput, type MatchupCard, type PlayerSeason, type Snapshot,
} from "../src";

const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["BOS", "NYK", "LAL", "DEN", "MIA", "PHX"];
const day = (n: number) => new Date(Date.UTC(2026, 10, 23 + n)).toISOString().slice(0, 10);
const days: Record<string, string[]> = {};
// Week of Nov 23: every team plays Mon, Wed, Fri; PHX also Sat and Sun.
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => [0, 2, 4].includes(i) || (t === "PHX" && i >= 5));
for (let i = 7; i < 14; i++) days[day(i)] = TEAMS.filter(() => [0, 2, 4].includes(i - 7));
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const league = { teams: 12, roster_spots: 13 };
const nm = (i: number) => fixture[i]!.name;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const roster = rank.slice(10, 23).map((i) => ({ name: nm(i) }));
const opponent = rank.slice(24, 37).map((i) => ({ name: nm(i) }));
const matchup = { weeks: 1500, lineup_slots: 10, opponent, opponent_name: "Splash Bros <3", week_label: "Week 6" };

describe("matchup card", () => {
  const m = analyze({ league, roster, matchup }, snapshot).matchup!;
  const c = m.card;

  test("every number on the card is the engine's own: headline, categories, likely final", () => {
    expect(c.kind).toBe("matchup");
    expect(c.headline).toEqual({ label: "week win chance", win_pct: m.week_win_pct });
    expect(c.categories!.map((x) => x.name)).toEqual([...CATEGORIES]);
    for (const x of c.categories!) expect(x.win_pct).toBe(m.categories[x.name as keyof typeof m.categories]);
    expect(c.likely_final).toEqual(likelyScore(m.distribution_pct)!);
    const k = Number(c.likely_final!.score.split("-")[0]);
    expect(m.distribution_pct[k]).toBe(Math.max(...m.distribution_pct));
    expect(c.footer.simulations).toBe(1500);
    expect(c.footer.method).toBe("season rates plus the NBA schedule");
    expect(c.footer.checked).toBe("2026-11-23");
  });

  test("header: labels as given, period from the schedule, live-score label", () => {
    expect(c.header).toEqual({ period_start: "2026-11-23", period_end: "2026-11-29", week_label: "Week 6", opponent: "Splash Bros <3", live_score: "fresh-week" });
  });

  test("tone: win at 60% or more, loss at 40% or less, even in between", () => {
    expect([toneOf(60), toneOf(59), toneOf(41), toneOf(40), toneOf(100), toneOf(0)]).toEqual(["win", "even", "even", "loss", "win", "loss"]);
    for (const x of c.categories!) expect(x.tone).toBe(toneOf(x.win_pct));
  });

  test("day strip: one day per day of the period, counted lineup's games from the schedule, totals match", () => {
    expect(c.days.map((d) => d.weekday)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(c.days[0]!.state).toBe("today"); // as_of is the snapshot date, a Monday; nothing banked
    expect(c.days.every((d) => d.state !== "done")).toBe(true);
    expect(c.days[1]!.you).toBe(0); // nobody plays Tuesday
    const counted = (rows: typeof m.rosters.you) => rows.filter((r) => r.counted).reduce((t, r) => t + r.games, 0);
    expect(c.games_left.you).toBe(counted(m.rosters.you));
    expect(c.games_left.opponent).toBe(counted(m.rosters.opponent!));
    expect(c.games_left.you).toBe(c.days.reduce((t, d) => t + d.you, 0));
    for (const d of c.days) expect(d.you).toBeLessThanOrEqual(10);
  });

  test("mid-week: days before as_of are done, today is marked, games left skip the done days", () => {
    const banked = { pts: 300, reb: 120, ast: 70, stl: 18, blk: 12, fg3m: 35, tov: 40, fgm: 110, fga: 230, ftm: 45, fta: 58 };
    const games_left = Object.fromEntries(TEAMS.map((t) => [t, t === "PHX" ? 3 : 1]));
    const o = analyze({ league, roster, as_of: day(3), matchup: { ...matchup, so_far: { you: banked, opponent: banked, games_left } } }, snapshot).matchup!;
    expect(o.card.header.live_score).toBe("exact");
    expect(o.card.days.map((d) => d.state)).toEqual(["done", "done", "done", "today", "upcoming", "upcoming", "upcoming"]);
    expect(o.card.games_left.you).toBe(o.card.days.slice(3).reduce((t, d) => t + d.you, 0));
    expect(o.card.games_left.you).toBeLessThan(c.games_left.you);
  });

  test("typical opponents: no opponent games, labelled as typical", () => {
    const o = analyze({ league, roster, matchup: { weeks: 500, lineup_slots: 10 } }, snapshot).matchup!;
    expect(o.card.header.opponent).toBe("typical opponents");
    expect(o.card.games_left.opponent).toBeNull();
    expect(o.card.days.every((d) => d.opponent === null)).toBe(true);
  });

  test("daily-lineup league: the headline is the week win chance with daily lineups, the strip the daily lineups' games", () => {
    const o = analyze({ league: { ...league, lineup_lock: "daily" }, roster, matchup: { ...matchup, daily: {} } }, snapshot).matchup!;
    const d = o.daily!;
    expect(o.card.headline).toEqual({ label: "week win chance with daily lineups", win_pct: d.baseline_week_win_pct });
    expect(o.card.likely_final).toEqual({ score: d.likely_final.categories!.most_likely, pct: d.likely_final.categories!.most_likely_pct });
    expect(d.games_by_day.length).toBe(7);
    expect(o.card.categories!.map((x) => x.win_pct)).toEqual(CATEGORIES.map((k) => d.categories_pct![k]!));
    expect(o.card.days.map((x) => [x.you, x.opponent])).toEqual(d.games_by_day.map((x) => [x.you, x.opponent!]));
    expect(o.card.games_left.you).toBe(Math.round(d.compare_with_weekly.your_games.daily_lineup));
    for (const x of d.games_by_day) expect(x.you).toBeLessThanOrEqual(10);
  });

  test("points league: expected points in place of category rows; custom categories keep the league's order", () => {
    const scoring = { Points: 1, Rebounds: 1.2, Assists: 1.5, Steals: 3, Blocks: 3, Turnovers: -1 };
    const p = (analyzeLeague({ league: { ...league, scoring }, roster, matchup }, snapshot) as AnyAnalyzeOutput).matchup!;
    expect(p.card.categories).toBeUndefined();
    expect(p.card.likely_final).toBeUndefined();
    expect(p.card.expected_points).toEqual(p.expected_points!);
    expect(p.card.headline.win_pct).toBe(p.week_win_pct);
    const cats = ["Points", "Rebounds", "Assists", "Double-doubles", "Turnovers"];
    const a = (analyzeLeague({ league: { ...league, categories: cats }, roster, matchup }, snapshot) as AnyAnalyzeOutput).matchup!;
    expect(a.card.categories!.map((x) => x.name)).toEqual(a.categories_used);
    expect(a.card.likely_final).toEqual(likelyScore(a.distribution_pct)!);
    if (a.week_tie_pct) expect(a.card.headline.tie_pct).toBe(a.week_tie_pct);
  });

  test("a two-week period gets fourteen days: the strip takes its length from the period (#43)", () => {
    const by = Array.from({ length: 14 }, (_, i) => ({ date: day(i), you: i % 3, opponent: (i + 1) % 3 }));
    const src = { ...m, daily: { ...({} as NonNullable<typeof m.daily>), from: day(9), baseline_week_win_pct: 61, likely_final: {}, games_by_day: by }, so_far_counted: true };
    const two = buildMatchupCard(src, { snapshot, periodEnd: day(13), asOf: day(9), me: { chosen: [] } as never, gamesFor: () => 3, points: false, categoryOrder: [...CATEGORIES] });
    expect(two.days.length).toBe(14);
    expect(two.header.period_end).toBe(day(13));
    expect(two.days.filter((d) => d.state === "done").length).toBe(9);
    expect(two.days[9]!.state).toBe("today");
    expect(two.games_left.you).toBe(by.slice(9).reduce((t, d) => t + d.you, 0));
    const html = renderMatchupCard(two);
    expect(html.match(/class="fa-day /g)!.length).toBe(14);
  });

  test("the HTML fragment is self-contained, flat and escaped", () => {
    const html = renderMatchupCard(c);
    expect(html.startsWith('<div class="fa-card">')).toBe(true);
    expect(html).not.toMatch(/gradient|shadow|<script|https?:/i);
    expect(html).toContain("Splash Bros &lt;3");
    expect(html).toContain(`${c.headline.win_pct}%`);
    expect(html).toContain("Week win chance");
    expect(html).toContain("prefers-color-scheme:dark");
    expect(html.match(/class="fa-fill /g)!.length).toBe(9);
    // Two font weights only: 400 and 500.
    for (const w of html.match(/font-weight:\d+/g)!) expect(["font-weight:400", "font-weight:500"]).toContain(w);
  });

  test("points card shows the three expected-points numbers and no bars", () => {
    const card: MatchupCard = { ...c, categories: undefined, likely_final: undefined, expected_points: { you: 512.4, opponent: 498, margin: 14.4 } };
    const html = renderMatchupCard(card);
    expect(html).toContain("512.4");
    expect(html).toContain("+14.4");
    expect(html).not.toContain("class=\"fa-fill");
  });
});
