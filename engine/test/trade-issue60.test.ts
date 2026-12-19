import { describe, expect, test } from "bun:test";
import fx from "./fixtures/issue46-live.json";
import { analyzeLeague, type AnalyzeInput, type Snapshot } from "../src";
import type { TradeOutput } from "../src/analyze";
import { estimateForm, lowConfidenceNote, roleChange, LOW_CONFIDENCE_GAMES, ROLE_CHANGE_MIN_GAMES, type PlayerBasis } from "../src/recent";
import type { SeasonAverages, SeasonLine } from "../src/types";
import * as dm from "./daily-moves.fixture";

/**
 * Issue #60: a player with 1 game this season (13 min) valued on last season's 38 games became the headline trade offer.
 * Live data of 2026-12-03, names anonymised: "Player 131" is that player (1 game, 13.0 min; 38 games at 33.2 min in 2025-26).
 */
const snapshot = fx.snapshot as unknown as Snapshot;
const KPJ = "Player 131";
const base = fx.requests.no_move as unknown as AnalyzeInput;
const mine = base.roster.map((r) => ({ name: r.name }));
const theirs = [...base.matchup!.opponent!.map((r) => ({ name: r.name })), { name: KPJ }];
const run = (trade: AnalyzeInput["trade"], snap: Snapshot = snapshot) =>
  (analyzeLeague({ league: { teams: 14, roster_spots: 13 }, as_of: "2026-12-03", roster: mine, trade } as AnalyzeInput, snap) as { trade: TradeOutput }).trade;

describe("confidence and the note (issue #60)", () => {
  const avg = (mpg: number): SeasonAverages => ({ pts: mpg / 2, reb: 5, ast: 3, stl: 1, blk: 0.5, fg3m: 1, fg_pct: 0.45, ft_pct: 0.8, turnovers: 2, fga: 12, fta: 3, fgm: 5.4, ftm: 2.4 });
  const L = (season: string, gp: number, mpg: number): SeasonLine => ({ season, gp, mpg, averages: avg(mpg) });
  const o = { reference: "2025-26", current: "2026-27", horizon: "rest_of_season" as const, recent: null };
  test("fewer than 5 games once the season is under way: low, flagged, with this season's minutes", () => {
    const e = estimateForm({ seasons: [L("2026-27", 1, 13), L("2025-26", 38, 33.18)] }, { ...o, seasonGames: 20 });
    expect(e.confidence).toBe("low");
    expect(e.basis!.few_games).toBe(true);
    expect(e.basis!.season_mpg).toBe(13);
    expect(lowConfidenceNote(e.basis)).toBe(`1 game this season (13 min, projected ${e.basis!.mpg}): value is mostly last season's`);
  });
  test("the season's first games: nobody has 5 yet, so nothing changes", () => {
    const e = estimateForm({ seasons: [L("2026-27", 1, 13), L("2025-26", 38, 33.18)] }, { ...o, seasonGames: LOW_CONFIDENCE_GAMES - 1 });
    expect(e.confidence).toBe("medium");
    expect(e.basis!.few_games).toBeUndefined();
    expect(lowConfidenceNote(e.basis)).toBeUndefined();
  });
  test("5 games: medium, as before", () => {
    const e = estimateForm({ seasons: [L("2026-27", 5, 30), L("2025-26", 38, 33.18)] }, { ...o, seasonGames: 20 });
    expect(e.confidence).toBe("medium");
    expect(lowConfidenceNote(e.basis)).toBeUndefined();
  });
  test("note wording: several games, near the projection, and no game this season", () => {
    const b = (g: number, mpg: number, season_mpg?: number): PlayerBasis => ({ basis: "season+2025-26", games: { season: g, last_season: 40 }, mpg, confidence: "low", few_games: true, ...(season_mpg !== undefined ? { season_mpg } : {}) });
    expect(lowConfidenceNote(b(3, 30, 31.7))).toBe("3 games this season (31.7 min a game): value is mostly last season's");
    expect(lowConfidenceNote(b(0, 30))).toBe("no game this season: value is last season's");
    expect(lowConfidenceNote({ ...b(3, 30, 31.7), few_games: undefined })).toBeUndefined();
  });
  test("role change: 2 games this season against last season are enough (measured), 1 is not", () => {
    expect(ROLE_CHANGE_MIN_GAMES.season).toBe(2);
    const last = L("2025-26", 60, 30);
    expect(roleChange({}, L("2026-27", 2, 14), last, null)).toEqual({ from_mpg: 30, to_mpg: 14, window: "season", vs: "last_season" });
    expect(roleChange({}, L("2026-27", 1, 13), last, null)).toBeUndefined();
  });
});

/** Search on the synthetic league of #40/#52 with a season under way (20 games each); then the best offer's player has 1 game. */
const S2: Snapshot = {
  ...dm.snapshot,
  players: dm.snapshot.players.map((p) => ({ ...p, seasons: [{ ...p.seasons[0]!, season: "2026-27", gp: 20 }, ...p.seasons] })),
};
const runS = (snap: Snapshot, trade: Record<string, unknown>) =>
  (analyzeLeague({ league: { teams: 14, roster_spots: 13 }, as_of: "2026-11-23", roster: dm.mine.map(dm.ref), trade: { weeks: 600, lineup_slots: 10, search: true, top: 5, horizon: "weeks", other_roster: dm.other.map(dm.ref), ...trade } } as AnalyzeInput, snap) as { trade: TradeOutput }).trade;
const plain = runS(S2, {});
// G: the best offered player whose swap, once he has 1 game, still helps both sides (only those are listed apart when held out;
// issue #106 offers may cost them a little). On Fantasy Value (issue #127) that is not always the first offer.
const lowConf = (g: string): Snapshot => ({ ...S2, players: S2.players.map((p) => (p.name === g ? { ...p, seasons: [{ ...p.seasons[0]!, gp: 1, mpg: 13 }, ...p.seasons.slice(1)] } : p)) });
const gets = [...new Set(runS(S2, { top: 30 }).offers!.map((o) => o.get))];
const G = gets.find((g) => runS(lowConf(g), { top: 30 }).near_misses?.some((x) => x.reason === "low_confidence")) ?? gets[0]!;
const S3: Snapshot = lowConf(G);

describe("trade search holds out a low-confidence player you would get (issue #60)", () => {
  // top 30: on Fantasy Value (issue #127) each get comes with three equal gives, so his swap can rank below 10th.
  const held = runS(S3, { top: 30 });
  const incl = runS(S3, { include_low_confidence: true, top: 30 });
  const note = (t: TradeOutput) => t.players_basis![G]!;
  test("the season is under way and he has 1 game: low confidence, flagged", () => {
    expect(plain.near_misses?.some((x) => x.reason === "low_confidence") ?? false).toBe(false);
    expect(note(held).confidence).toBe("low");
    expect(note(held).few_games).toBe(true);
    expect(note(held).season_mpg).toBe(13);
  });
  const NOTE = () => `${G}: ${lowConfidenceNote(note(held))}`;
  test("with include_low_confidence his swap is still an offer, flagged on the offer and the card", () => {
    // Issue #106: a near-fair swap (costs them less than it gains you) may now rank above his.
    const his = incl.offers!.find((x) => x.get === G)!;
    expect(his).toBeDefined();
    expect(his.low_confidence).toEqual([NOTE()]);
    expect(incl.offers!.filter((x) => x.get !== G).every((x) => x.low_confidence === undefined)).toBe(true);
    expect(incl.near_misses?.some((x) => x.reason === "low_confidence") ?? false).toBe(false);
    // The card shows the first few offers; the flag is on the card when his offer is among them.
    const onCard = incl.card!.offers!.some((x) => x.get === G);
    expect(incl.card!.notes.includes(`${NOTE()}.`)).toBe(onCard);
  });
  test("by default it is not an offer: listed apart with the reason, one line for him, and the card says why", () => {
    expect(held.offers!.some((x) => x.get === G)).toBe(false);
    const nm = held.near_misses!.filter((x) => x.reason === "low_confidence");
    expect(nm.map((x) => x.get)).toEqual([G]);
    expect(nm[0]!.low_confidence).toEqual([NOTE()]);
    expect(nm[0]!.you.delta_points).toBeGreaterThan(0);
    expect(nm[0]!.other_team.delta_points).toBeGreaterThanOrEqual(0);
    expect(held.explain).toContain("1 swap that helps both sides would bring you a player with few games this season");
    expect(held.assumptions.some((a) => a.includes("include_low_confidence"))).toBe(true);
    expect(held.card!.notes).toContain(`Not offered: ${nm[0]!.give} → ${G} (${lowConfidenceNote(note(held))}).`);
    expect(held.card!.offers!.some((x) => x.get === G)).toBe(false);
  });
  test("the offers are the ones without him, in the same order", () => {
    const rest = incl.offers!.filter((x) => x.get !== G).map((x) => [x.give, x.get]);
    expect(held.offers!.map((x) => [x.give, x.get]).slice(0, rest.length)).toEqual(rest);
  });
  test("evaluate: the trade is scored as before, with the flag beside it", () => {
    const ev = (snap: Snapshot) => runS(snap, { search: undefined, give: [{ name: incl.offers![0]!.give }], get: [{ name: G }] });
    const e = ev(S3);
    expect(e.low_confidence).toEqual([NOTE()]);
    expect(e.card!.notes).toContain(`${NOTE()}.`);
    expect(ev(S2).low_confidence).toBeUndefined();
  });
});

describe("live data of 2026-12-03: the 1-game player of the issue", () => {
  // ADR 0008: his one game is under the 3-game minimum, so minutes come from last season and the season before (31.8 before).
  test("valued low confidence and flagged in a trade", () => {
    const e = run({ weeks: 300, lineup_slots: 10, horizon: "weeks", give: [mine[0]!], get: [{ name: KPJ }], other_roster: theirs });
    expect(e.players_basis![KPJ]!.confidence).toBe("low");
    expect(e.low_confidence).toEqual([`${KPJ}: 1 game this season (13 min, projected 28.5): value is mostly last season's`]);
  });
});
