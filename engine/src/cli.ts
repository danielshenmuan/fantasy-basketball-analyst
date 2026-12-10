#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { renderMatchupCard, renderTeamCheckCard, renderTradeCard, type MatchupCard, type TeamCheckCard, type TradeCard } from "./card";
import { renderWaiverCard, type WaiverCard } from "./card-waiver";
import { analyzeLeague, type AnalyzeInput } from "./analyze";
import { renderOutlookCard, type OutlookCard } from "./card-outlook";
import { renderLineupCard, type LineupCard } from "./card-lineup";
import { renderRotoTradeCard, renderRotoWaiverCard, type RotoTradeCard, type RotoWaiverCard } from "./card-roto";
import { renderStreamingCard, type StreamingCard } from "./card-streaming";
import { renderRotoStandingsCard, type RotoStandingsCard } from "./card-standings";
import type { Snapshot } from "./snapshot";
import { markBundled, markStale } from "./stale";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = `Usage: analyze.mjs --snapshot <snapshot.json | https://url> [--input <request.json>]
Reads a request as JSON from --input or stdin:
  {"league":{"teams":12,"roster_spots":13},"roster":[{"name":"Nikola Jokic"},{"name":"Max Strus","status":"IL"}]}
Prints the team assessment as JSON.
A request with "draft" is draft help (snake drafts, head-to-head categories or points):
  {"league":{"teams":12,"roster_spots":13},"draft":{"my_slot":5,"picks":["Nikola Jokic","..."]}}
  --card-html <file>  also write the matchup card (an HTML fragment) to <file>, when the request has a matchup.
  --lineup-card-html <file>  also write the daily lineup card (an HTML fragment) to <file>, when the matchup has a daily section.
  --team-card-html <file>  also write the team-check card (an HTML fragment) to <file>.
  --trade-card-html <file>  also write the trade card (an HTML fragment) to <file>, when the request has a trade (roto too).
  --outlook-card-html <file>  also write the outlook card (an HTML fragment) to <file>, when the request has an outlook.
  --waiver-card-html <file>  also write the waiver card (an HTML fragment) to <file>, when the request has a waiver (roto too).
  --streaming-card-html <file>  also write the streaming card (an HTML fragment) to <file>: from matchup.daily.stream, else from waiver.adds_left.
  --standings-card-html <file>  also write the roto standings card (an HTML fragment) to <file>, in a roto league.`;

/** The copy of the data bundled with the plugin (skills/team-check/data/snapshot.json, beside this script's folder). */
const BUNDLED = fileURLToPath(new URL("../data/snapshot.json", import.meta.url));
const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };

/** Downloads the data, or reads a file. Issue #75: when the download fails, falls back to the bundled copy and says so. */
async function loadSnapshot(src: string): Promise<{ snapshot: Snapshot; bundled: boolean }> {
  if (!src.startsWith("https://")) return { snapshot: JSON.parse(readFileSync(src, "utf8")) as Snapshot, bundled: same(src, BUNDLED) };
  try {
    const r = await fetch(src, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`could not download the snapshot (HTTP ${r.status})`);
    return { snapshot: (await r.json()) as Snapshot, bundled: false };
  } catch (e) {
    let local: Snapshot;
    try { local = JSON.parse(readFileSync(BUNDLED, "utf8")) as Snapshot; } catch { throw e; }
    return { snapshot: local, bundled: true };
  }
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

try {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(USAGE);
  } else {
    const snapPath = arg("--snapshot");
    if (!snapPath) throw new Error("missing --snapshot <file>");
    const { snapshot, bundled } = await loadSnapshot(snapPath);
    const inputPath = arg("--input");
    const input = JSON.parse(readFileSync(inputPath ?? 0, "utf8")) as AnalyzeInput;
    const out = analyzeLeague(input, snapshot);
    // Issue #75: old data against today when the request names no day; the bundled copy named on every card.
    if (!input.as_of) markStale(out as never, snapshot, new Date().toISOString().slice(0, 10));
    if (bundled) markBundled(out as never, snapshot);
    const cardPath = arg("--card-html");
    if (cardPath) {
      const card = (out as { matchup?: { card?: MatchupCard } }).matchup?.card;
      if (!card) throw new Error("--card-html needs a request with a matchup");
      writeFileSync(cardPath, renderMatchupCard(card) + "\n");
    }
    const lineupCardPath = arg("--lineup-card-html");
    if (lineupCardPath) {
      const card = (out as { matchup?: { lineup_card?: LineupCard } }).matchup?.lineup_card;
      if (!card) throw new Error("--lineup-card-html needs a matchup with a daily section (matchup.daily, in a daily-lock league)");
      writeFileSync(lineupCardPath, renderLineupCard(card) + "\n");
    }
    const teamCardPath = arg("--team-card-html");
    if (teamCardPath) {
      const card = (out as { team_card?: TeamCheckCard }).team_card;
      if (!card) throw new Error("--team-card-html: this request has no team-check card");
      writeFileSync(teamCardPath, renderTeamCheckCard(card) + "\n");
    }
    const tradeCardPath = arg("--trade-card-html");
    if (tradeCardPath) {
      const card = (out as { trade?: { card?: TradeCard | RotoTradeCard } }).trade?.card;
      if (!card) throw new Error("--trade-card-html: this request has no trade card");
      writeFileSync(tradeCardPath, (card.kind === "roto-trade" ? renderRotoTradeCard(card) : renderTradeCard(card)) + "\n");
    }
    const outlookCardPath = arg("--outlook-card-html");
    if (outlookCardPath) {
      const card = (out as { outlook?: { card?: OutlookCard } }).outlook?.card;
      if (!card) throw new Error("--outlook-card-html needs a request with an outlook");
      writeFileSync(outlookCardPath, renderOutlookCard(card) + "\n");
    }
    const waiverCardPath = arg("--waiver-card-html");
    if (waiverCardPath) {
      const card = (out as { waiver?: { card?: WaiverCard | RotoWaiverCard } }).waiver?.card;
      if (!card) throw new Error("--waiver-card-html: this request has no waiver card");
      writeFileSync(waiverCardPath, (card.kind === "roto-waiver" ? renderRotoWaiverCard(card) : renderWaiverCard(card)) + "\n");
    }
    const streamingCardPath = arg("--streaming-card-html");
    if (streamingCardPath) {
      const o = out as { matchup?: { streaming_card?: StreamingCard }; waiver?: { streaming_card?: StreamingCard } };
      const card = o.matchup?.streaming_card ?? o.waiver?.streaming_card;
      if (!card) throw new Error("--streaming-card-html needs matchup.daily.stream (a daily-lock matchup) or waiver.adds_left");
      writeFileSync(streamingCardPath, renderStreamingCard(card) + "\n");
    }
    const standingsCardPath = arg("--standings-card-html");
    if (standingsCardPath) {
      const card = (out as { standings_card?: RotoStandingsCard }).standings_card;
      if (!card) throw new Error("--standings-card-html needs a roto league (league.format \"roto\")");
      writeFileSync(standingsCardPath, renderRotoStandingsCard(card) + "\n");
    }
    console.log(JSON.stringify(out, null, 2));
  }
} catch (e) {
  console.error(JSON.stringify({ error: e instanceof Error ? e.message : String(e), usage: USAGE }));
  process.exit(1);
}
