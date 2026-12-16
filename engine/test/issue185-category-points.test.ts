/**
 * Issue #185: in a category league Yahoo's team_points is the number of categories won so far, not fantasy points. It must not
 * reach so_far as `points` (the calculator reads that as PTS and warned "so_far gives points (3) and pts (113)"). Made-up data.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseYahooXml } from "../src/yahoo/vendor/client";
import { linkedMatchup } from "../src/yahoo/map";

const xml = readFileSync(join(import.meta.dir, "fixtures", "yahoo", "scoreboard-complete.xml"), "utf8")
  .replace(/<\/team_stats>/g, "</team_stats><team_points><coverage_type>week</coverage_type><total>3</total></team_points>");

test("a category league's team_points (categories won) is left out of so_far", () => {
  const m = linkedMatchup(parseYahooXml(xml), "466.l.1001.t.3")!;
  expect(m.so_far!.you.points).toBeUndefined();
  expect(m.so_far!.opponent.points).toBeUndefined();
  expect(m.so_far!.you.pts).toBe(997);
});

test("a points league keeps team_points: it is the fantasy score", () => {
  const m = linkedMatchup(parseYahooXml(xml.replace("<scoring_type>head</scoring_type>", "<scoring_type>headpoint</scoring_type>")), "466.l.1001.t.3")!;
  expect(m.so_far!.you.points).toBe(3);
});
