#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { renderMatchupCard, type MatchupCard } from "./card";
import { analyzeLeague, type AnalyzeInput } from "./analyze";
import type { Snapshot } from "./snapshot";

const USAGE = `Usage: analyze.mjs --snapshot <snapshot.json | https://url> [--input <request.json>]
Reads a request as JSON from --input or stdin:
  {"league":{"teams":12,"roster_spots":13},"roster":[{"name":"Nikola Jokic"},{"name":"Max Strus","status":"IL"}]}
Prints the team assessment as JSON.
  --card-html <file>  also write the matchup card (an HTML fragment) to <file>, when the request has a matchup.`;

async function loadSnapshot(src: string): Promise<Snapshot> {
  if (!src.startsWith("https://")) return JSON.parse(readFileSync(src, "utf8")) as Snapshot;
  const r = await fetch(src, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`could not download the snapshot (HTTP ${r.status})`);
  return (await r.json()) as Snapshot;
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
    const snapshot = await loadSnapshot(snapPath);
    const inputPath = arg("--input");
    const input = JSON.parse(readFileSync(inputPath ?? 0, "utf8")) as AnalyzeInput;
    const out = analyzeLeague(input, snapshot);
    const cardPath = arg("--card-html");
    if (cardPath) {
      const card = (out as { matchup?: { card?: MatchupCard } }).matchup?.card;
      if (!card) throw new Error("--card-html needs a request with a matchup");
      writeFileSync(cardPath, renderMatchupCard(card) + "\n");
    }
    console.log(JSON.stringify(out, null, 2));
  }
} catch (e) {
  console.error(JSON.stringify({ error: e instanceof Error ? e.message : String(e), usage: USAGE }));
  process.exit(1);
}
