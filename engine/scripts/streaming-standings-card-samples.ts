/**
 * Writes the streaming card and roto standings card samples in docs/cards: a request and the rendered card page. They reuse
 * the other samples' requests (same rosters, real names): the daily lineup week with streamers and three adds left, the
 * nine-category waiver with two adds left, the same with no add that helps, and the 10-team roto league of the team-check sample.
 *
 * Run:  bun scripts/streaming-standings-card-samples.ts snapshot.json
 * Snapshot: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { renderStreamingCard, type StreamingCard } from "../src/card-streaming";
import { renderRotoStandingsCard, type RotoStandingsCard } from "../src/card-standings";
import type { Snapshot } from "../src/snapshot";

const snapshot = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Snapshot;
const out = new URL("../../docs/cards/", import.meta.url).pathname;
const request = (name: string) => JSON.parse(readFileSync(`${out}${name}-sample-request.json`, "utf8"));

function page(name: string, title: string, input: AnalyzeInput, html: string, card: unknown) {
  writeFileSync(`${out}${name}-request.json`, JSON.stringify(input) + "\n");
  writeFileSync(`${out}${name}.html`,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{margin:0;padding:24px;background:#fafaf8}@media (prefers-color-scheme:dark){body{background:#141413}}</style></head><body>\n` +
    html + "\n</body></html>\n");
  console.log(name, JSON.stringify(card));
}

// Daily-lock week: the lineup sample's matchup, with free agents to stream and three adds left.
{
  const lw = request("lineup-week");
  const free = request("waiver-9cat").waiver.candidates.slice(0, 12);
  const input = { ...lw, matchup: { ...lw.matchup, daily: { stream: { candidates: free, adds_left: 3 } } } } as AnalyzeInput;
  const card = (analyzeLeague(input, snapshot) as { matchup: { streaming_card: StreamingCard } }).matchup.streaming_card;
  page("streaming-daily-sample", "Streaming card sample: daily lineups", input, renderStreamingCard(card), card);
}
// Weekly lineups: the waiver sample with two adds left (best use of adds).
{
  const w = request("waiver-9cat");
  const input = { ...w, waiver: { ...w.waiver, adds_left: 2 } } as AnalyzeInput;
  const card = (analyzeLeague(input, snapshot) as { waiver: { streaming_card: StreamingCard } }).waiver.streaming_card;
  page("streaming-adds-sample", "Streaming card sample: best use of adds", input, renderStreamingCard(card), card);
}
// No add helps: the waiver sample whose candidates add nothing.
{
  const w = request("waiver-none");
  const input = { ...w, waiver: { ...w.waiver, adds_left: 2 } } as AnalyzeInput;
  const card = (analyzeLeague(input, snapshot) as { waiver: { streaming_card: StreamingCard } }).waiver.streaming_card;
  page("streaming-none-sample", "Streaming card sample: no add helps", input, renderStreamingCard(card), card);
}
// Roto: every team's expected finish in the team-check sample's league.
{
  const input = request("team-check-roto") as AnalyzeInput;
  const card = (analyzeLeague(input, snapshot) as { standings_card: RotoStandingsCard }).standings_card;
  page("standings-roto-sample", "Roto standings card sample", input, renderRotoStandingsCard(card), card);
}
