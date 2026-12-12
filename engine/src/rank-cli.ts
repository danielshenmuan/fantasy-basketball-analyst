#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { rankPlayers, type RankInput } from "./rank";
import type { Snapshot } from "./snapshot";

/**
 * rank.mjs --snapshot <snapshot.json> [--input <rank-input.json>] [--out <out.json>]
 * Run nightly by nba_api's snapshot export (issue #127). Input: {"reference"?, "windows"?: {last1|last7|last14|last30: {id: line}},
 * "games"?: [GameLine], "min_games"?: {window: n}}. Output: rankings for every window, the baseline, the weights and each game's fantasy score.
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const snap = arg("--snapshot");
if (!snap) { console.error("Usage: rank.mjs --snapshot <snapshot.json> [--input <in.json>] [--out <out.json>]"); process.exit(2); }
const snapshot = JSON.parse(readFileSync(snap, "utf8")) as Snapshot;
const inPath = arg("--input");
const input = (inPath ? JSON.parse(readFileSync(inPath, "utf8")) : {}) as RankInput;
const out = JSON.stringify(rankPlayers(snapshot, input));
const outPath = arg("--out");
if (outPath) writeFileSync(outPath, out); else process.stdout.write(out);
