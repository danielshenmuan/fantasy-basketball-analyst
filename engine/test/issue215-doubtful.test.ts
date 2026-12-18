import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, analyzeLeague, buildWaiverCard, renderWaiverCard, type AnalyzeInput, type PlayerSeason, type Snapshot } from "../src";
import { buildPool, doubtfulSkipNote } from "../src/pool";
import type { RotoOutput } from "../src/analyzeRoto";
import { buildRotoWaiverCard } from "../src/card-roto";

// Issue #107: a roto waiver request built the documented way (the free-agent pool as `candidate_lists`) must score those
// players, not silently ignore them and say "No pickup raises your expected roto points".
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS"];
const ext = (a: PlayerSeason["averages"]) => ({ ...a, fgm: a.fga * a.fg_pct, ftm: a.fta * a.ft_pct, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.05, td_rate: 0.002 });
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
const totalsOf = (names: string[]) => {
  const ps = names.map((n) => fixture.find((p) => p.name === n)!), sum = (f: (a: ReturnType<typeof ext>) => number) => ps.reduce((s, p) => s + 20 * f(ext(p.averages)), 0);
  return { Points: sum((a) => a.pts), Rebounds: sum((a) => a.reb), Assists: sum((a) => a.ast), Steals: sum((a) => a.stl), Blocks: sum((a) => a.blk), "3-pointers made": sum((a) => a.fg3m), Turnovers: sum((a) => a.turnovers),
    FGM: sum((a) => a.fgm), FGA: sum((a) => a.fga), FTM: sum((a) => a.ftm), FTA: sum((a) => a.fta) };
};
const input = (waiver: unknown, extra: Partial<AnalyzeInput> = {}): AnalyzeInput => ({
  league: { teams: S, roster_spots: 11, format: "roto", categories: NINE, standings: rosters.map((r, i) => ({ team: `Team ${i + 1}`, ...(i === 0 ? { me: true } : { roster: r.map((name) => ({ name })) }), totals: totalsOf(r) })) },
  roster: rosters[0]!.map((name) => ({ name })), seed: 3, roto: { sims: 400 }, waiver: waiver as never, ...extra,
});
const run = (i: AnalyzeInput) => analyzeLeague(i, snapshot) as RotoOutput;


/**
 * Issue #215 (Daniel's decision): never recommend a Doubtful player (waiver add, streamer, trade target); a Questionable one only
 * with the risk stated. Fixture as issue #107's: six teams, free agents are the next players by value.
 */
const fa = byValue.slice(S * 10, S * 10 + 12).map((p) => ({ name: p.name }));
const h2h = (extra: Partial<AnalyzeInput>) => analyze({ league: { teams: S, roster_spots: 11, categories: NINE }, roster: rosters[0]!.map((name) => ({ name })), as_of: "2026-11-16", seed: 3, ...extra } as AnalyzeInput, snapshot);
const d1 = fa[0]!.name;
// The Questionable one: the best move once d1 is left out, so it is listed and its risk line shows.
const q1 = h2h({ waiver: { candidates: fa.slice(1), top: 20 } as never }).waiver!.moves[0]!.add;
const tagged = fa.map((c) => (c.name === d1 ? { ...c, injury: "DOUBTFUL" } : c.name === q1 ? { ...c, injury: "Q" } : c));

describe("issue #215: the pool leaves Doubtful players out, by name", () => {
  test("buildPool counts and names them", () => {
    const { candidates, info } = buildPool([{ by: "Points", players: tagged }], {});
    expect(candidates.map((c) => c.name)).not.toContain(d1);
    expect(candidates.map((c) => c.name)).toContain(q1);
    expect(info.dropped.doubtful).toBe(1);
    expect(info.doubtful).toEqual([d1]);
  });
  test("the note lists who was skipped", () => {
    expect(doubtfulSkipNote(["A", "B"])).toBe("Not suggested because the league page lists them Doubtful: A, B.");
  });
});

describe("issue #215: head-to-head waiver", () => {
  for (const [label, w] of [["candidates", { candidates: tagged, top: 20 }], ["candidate_lists", { candidate_lists: [{ by: "Points", players: tagged }], top: 20 }]] as const) {
    test(`${label}: a Doubtful free agent is never a move; a Questionable one carries a risk line`, () => {
      const o = h2h({ waiver: w as never }).waiver!;
      expect(o.moves.map((m) => m.add)).not.toContain(d1);
      expect(o.not_ranked.map((u) => u.add)).not.toContain(d1);
      expect(o.doubtful_skipped).toEqual([d1]);
      expect(o.assumptions).toContain(doubtfulSkipNote([d1]));
      expect(o.moves.some((m) => m.add === q1)).toBe(true);
      for (const m of o.moves) {
        if (m.add === q1) expect(m.risk).toContain("Questionable");
        else expect(m.risk).toBeUndefined();
      }
      const card = buildWaiverCard(o, { periodWeeks: [1], categoryOrder: ["PTS", "REB", "AST", "STL", "BLK", "3PM", "FG%", "FT%", "TO"] } as never);
      expect(card.notes).toContain(doubtfulSkipNote([d1]));
      expect(renderWaiverCard(card)).toContain("Risk: ");
    }, 120000);
  }
});

describe("issue #215: trade search", () => {
  test("a Doubtful player on the other roster is never offered to you, unless you ask for him", () => {
    const other = rosters[1]!.map((name, i) => (i < 4 ? { name, injury: "DOUBTFUL" } : i === 4 ? { name, injury: "GTD" } : { name }));
    const doubtful = other.slice(0, 4).map((r) => r.name);
    const o = h2h({ trade: { search: true, top: 10, other_roster: other } as never }).trade!;
    for (const x of o.offers ?? []) for (const g of x.get.split(" + ")) expect(doubtful).not.toContain(g);
    expect(o.assumptions.some((a) => a.startsWith("Not suggested because the league page lists them Doubtful"))).toBe(true);
    for (const x of o.offers ?? []) if (x.get === other[4]!.name) expect(x.risk?.[0]).toContain("GTD (game-time decision)");
  }, 120000);
});

describe("issue #215: roto waiver", () => {
  test("Doubtful left out with a note; Questionable carries a risk line", () => {
    const w = (analyzeLeague(input({ candidates: tagged, top: 20 }), snapshot) as RotoOutput).waiver!;
    expect(w.moves.map((m) => m.add)).not.toContain(d1);
    expect(w.doubtful_skipped).toEqual([d1]);
    const q = w.moves.find((m) => m.add === q1);
    if (q) expect(q.risk).toContain("Questionable");
    expect(buildRotoWaiverCard({ ...(analyzeLeague(input({ candidates: tagged }), snapshot) as RotoOutput) }).notes).toContain(doubtfulSkipNote([d1]));
  }, 120000);
});

describe("issue #215: daily streaming", () => {
  test("a Doubtful streamer is left out with a note; a Questionable one carries a risk line", () => {
    const opp = rosters[1]!.map((name) => ({ name }));
    const m = analyze({ league: { teams: S, roster_spots: 11, categories: NINE, lineup_lock: "daily" }, roster: rosters[0]!.map((name) => ({ name })), as_of: "2026-11-16", seed: 3,
      matchup: { week_start: "2026-11-16", weeks: 800, lineup_slots: 10, opponent: opp, daily: { stream: { candidates: tagged, top: 5 } } } } as never, snapshot).matchup!;
    const s = m.daily!.streaming!;
    expect(s.moves.map((x) => x.add)).not.toContain(d1);
    expect(s.doubtful_skipped).toEqual([d1]);
    expect(m.daily!.notes).toContain(doubtfulSkipNote([d1]));
    for (const x of s.moves) expect(Boolean(x.risk)).toBe(x.add === q1);
    expect(m.streaming_card!.notes).toContain(doubtfulSkipNote([d1]));
  }, 120000);
});
