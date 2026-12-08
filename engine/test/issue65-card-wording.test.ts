import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { TBD_NOTE } from "../src/card";
import { expectedText } from "../src/card-picks";
import { dropCostText } from "../src/dropguard";
import { moveTiming } from "../src/daily";
import { buildWaiverCard } from "../src/card-waiver";
import { buildOutlookCard } from "../src/card-outlook";
import type { WaiverOutput } from "../src/analyze";

/** Issue #65: short card wording. Every card line changes a decision, in as few words as possible. */

describe("issue #65: short strings", () => {
  test("timing is a short instruction", () => {
    const d = (n: number) => `2026-12-${String(7 + n).padStart(2, "0")}`;
    const drop = (days: number[]) => ({ dates: new Map(days.map((n) => [d(n), 1])) });
    expect(moveTiming(null, d(0), d(0), d(0), false, d(0)).text).toBe("Do today");
    expect(moveTiming(null, d(3), d(0), d(0), false, d(0)).text).toBe("Do by Thu Dec 10");
    expect(moveTiming(drop([0]), d(3), d(0), d(0), false, d(0)).text).toBe("Do after tonight's games");
    expect(moveTiming(drop([5]), d(6), d(0), d(0), true, d(0)).text).toBe("Do after Sat Dec 12's games");
  });
  test("a drop's season effect: a short signed tag when real, nothing otherwise", () => {
    expect(dropCostText({ week_win_points: -5, delta_categories: -0.2 })).toBe("−0.2 cat/wk rest of season");
    expect(dropCostText({ week_win_points: 5, delta_categories: 0.2 })).toBe("+0.2 cat/wk rest of season");
    expect(dropCostText({ week_win_points: -0.4 })).toBe("");
    for (const w of [-3, -0.2, 0, 0.3, 4]) expect(dropCostText({ week_win_points: w })).not.toContain("nothing");
  });
  test("expected totals: the categories in play, rounded", () => {
    expect(expectedText({ PTS: 18.3, REB: 15.1, BLK: 4.2, "FG%": 72.7, FGA: 10 }, 3)).toBe("3 games: 18 pts, 15 reb, 4 blk, 73% FG");
  });
  test("one schedule note for weeks, periods and the season", () => {
    expect(TBD_NOTE).toBe("Some games still TBD: game counts may be low.");
    const o = { moves: [], not_ranked: [], schedule_incomplete: true, baseline_week_win_pct: 40, games_source: "schedule" } as unknown as WaiverOutput;
    expect(buildWaiverCard(o, { categoryOrder: ["PTS"], points: false, daily: false, periodWeeks: [1, 1] }).notes).toEqual([TBD_NOTE]);
    const out = { schedule_incomplete: true, expected_final_wins: 5, per_week: [] } as never;
    expect(buildOutlookCard(out, { record: { wins: 1, losses: 1 }, remaining: [], playoffs: { teams: 4 } } as never, { format: "9 categories" }).notes).toEqual([TBD_NOTE]);
  });
});

/**
 * Every line of text on the sample cards in docs/cards is about 60 characters or less, unless it is on this allow-list (lines
 * whose length comes from the data: names, category lists, or wording an issue fixed). Add to the list only on purpose.
 */
const ALLOWED: RegExp[] = [
  /^\d+ games?: /, // expected totals over the games, one entry per category in play
  /^In play now: /, /^No pickup changes: /, // category status lists
  /^Punting .+: (these numbers count every category|moves are ranked on every category; .+)\.$/, // issue #98's wording, names the punt
  /^Overall .+; with your stated punt \(.+\): .+ of \d+\.$/, /^With your stated punt \(.+\), over the \d+ kept categories/, // issue #98
  /^Not offered: /, // issue #60, names the two players
  /may look lopsided/, // issue #50 veto note, names the two players
];
const MAX = 60;

function textLines(html: string): string[] {
  const body = html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<title>[\s\S]*?<\/title>/g, "");
  // Every element is its own line, except bold runs inside a sentence.
  return body.replace(/<\/?b[^>]*>/g, "").split(/<[^>]+>/).map((t) => t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim()).filter(Boolean);
}

describe("issue #65: no card line over about 60 characters", () => {
  const dir = new URL("../../docs/cards/", import.meta.url).pathname;
  const files = readdirSync(dir).filter((f) => f.endsWith(".html"));
  test("the samples exist", () => expect(files.length).toBeGreaterThan(10));
  for (const f of files) {
    test(f, () => {
      const long = textLines(readFileSync(dir + f, "utf8")).filter((t) => t.length > MAX && !ALLOWED.some((r) => r.test(t)));
      expect(long).toEqual([]);
    });
  }
  test("no 'costs nothing', no method notes", () => {
    for (const f of files) {
      const t = textLines(readFileSync(dir + f, "utf8")).join("\n");
      expect(t).not.toMatch(/costs nothing|No rush|Moves most|measurement only|compare_with_weekly|schedule_days|lineup_lock|team to be announced/);
    }
  });
});
