import { describe, expect, test } from "bun:test";
import golden from "./fixtures/golden-2025-26.json";
import {
  CATEGORIES, ENGINE_VERSION, FV_WEIGHTS, categoryZ, fantasyValue,
  type Category, type LeagueBaselines, type SeasonAverages,
} from "../src";

const baselines = golden.baselines as LeagueBaselines;
const players = golden.players as unknown as {
  name: string; inputs: SeasonAverages;
  expected: { z: Record<Category, number>; z_total_season: number };
}[];
const EPS = 1e-6;

describe("golden: reproduces production GET /v1/player_baselines", () => {
  for (const p of players) {
    test(`${p.name}: every category z`, () => {
      const z = categoryZ(p.inputs, baselines);
      for (const c of CATEGORIES) {
        // The API returns the RAW turnover z (more turnovers = higher). The engine negates it so that
        // higher is better everywhere.
        const expected = c === "TO" ? -p.expected.z[c] : p.expected.z[c];
        expect(Math.abs(z[c] - expected)).toBeLessThan(EPS);
      }
    });
    test(`${p.name}: the plain sum of the z-scores equals the API's z_total_season`, () => {
      const z = categoryZ(p.inputs, baselines);
      const sum = CATEGORIES.reduce((t, c) => t + z[c], 0);
      expect(Math.abs(sum - p.expected.z_total_season)).toBeLessThanOrEqual(0.0006); // API rounds to 3 decimals
    });
  }
});

describe("Fantasy Value: fixed weights (issue #127)", () => {
  const jokic = players.find((p) => p.name.includes("Joki"))!;
  test("the weights are the one table: PTS/REB/AST 1, 3PM/BLK 0.9, STL/FG%/FT%/TO 0.7", () => {
    expect(FV_WEIGHTS).toEqual({ PTS: 1, REB: 1, AST: 1, "3PM": 0.9, BLK: 0.9, STL: 0.7, "FG%": 0.7, "FT%": 0.7, TO: 0.7 });
    for (const c of CATEGORIES) expect(fantasyValue(jokic.inputs, baselines).categories[c].weight).toBe(FV_WEIGHTS[c]);
  });
  test("total = sum of weight x z (TO already negated)", () => {
    const fv = fantasyValue(jokic.inputs, baselines), z = categoryZ(jokic.inputs, baselines);
    expect(Math.abs(fv.total - CATEGORIES.reduce((t, c) => t + FV_WEIGHTS[c] * z[c], 0))).toBeLessThan(EPS);
  });
});

describe("robustness", () => {
  test("a zero or missing league std yields 0, never NaN or Infinity", () => {
    const broken: LeagueBaselines = { ...baselines, stds: { ...baselines.stds, s_fg_imp: 0, s_ft_imp: 0, s_blk: 0 } };
    const fv = fantasyValue(players[0]!.inputs, broken);
    for (const c of CATEGORIES) expect(Number.isFinite(fv.categories[c].z)).toBe(true);
    expect(fv.categories["FG%"].z).toBe(0);
    expect(Number.isFinite(fv.total)).toBe(true);
  });
  test("results carry the engine version (receipts principle)", () => {
    expect(fantasyValue(players[0]!.inputs, baselines).engine_version).toBe(ENGINE_VERSION);
  });
});

describe("sign convention: higher is better in every category", () => {
  test("a turnover-prone player has a NEGATIVE TO score, a careful one a positive score", () => {
    const westbrook = players.find((p) => p.name.includes("Westbrook"))!; // raw TO z +2.68 (very turnover-prone)
    const wade = players.find((p) => p.name.includes("Wade"))!;           // raw TO z -1.07 (very careful)
    expect(categoryZ(westbrook.inputs, baselines).TO).toBeLessThan(0);
    expect(categoryZ(wade.inputs, baselines).TO).toBeGreaterThan(0);
  });
  test("contribution of TO equals weight x z (already signed)", () => {
    const w = players.find((p) => p.name.includes("Westbrook"))!;
    const fv = fantasyValue(w.inputs, baselines);
    expect(fv.categories.TO.contribution).toBeCloseTo(0.7 * fv.categories.TO.z, 12);
    expect(fv.categories.TO.contribution).toBeLessThan(0);
  });
});
