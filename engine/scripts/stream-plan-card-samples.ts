/**
 * Writes the streaming plan card samples in docs/cards (issue #44): a request and the rendered card page. They reuse the other
 * samples' rosters (real names) and the nine-category waiver sample's free agents:
 *   streaming-plan-sample         the daily lineup week of Dec 21 (one week), three adds left
 *   streaming-plan-period-sample  the two-week period of Dec 7 to Dec 20 (the lineup period sample), four adds left
 *
 * Run:  bun scripts/stream-plan-card-samples.ts snapshot.json
 * Snapshot: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { renderStreamingCard, type StreamingCard } from "../src/card-streaming";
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
const free = request("waiver-9cat").waiver.candidates;
const cardOf = (input: AnalyzeInput) => (analyzeLeague(input, snapshot) as { matchup: { streaming_card: StreamingCard } }).matchup.streaming_card;

// One week: the streaming sample's matchup, the week of Dec 21, three adds left.
{
  const r = request("streaming-daily");
  const input = { ...r, matchup: { ...r.matchup, week_start: "2026-12-21", week_label: "Week 10", scenarios: [], daily: { stream: { candidates: free, adds_left: 3 } } } } as AnalyzeInput;
  const card = cardOf(input);
  page("streaming-plan-sample", "Streaming plan card sample: one week", input, renderStreamingCard(card), card);
}
// Two weeks: the lineup period sample (Dec 7 to Dec 20), four adds left.
{
  const r = request("lineup-period");
  const input = { ...r, matchup: { ...r.matchup, daily: { ...(r.matchup.daily ?? {}), stream: { candidates: free, adds_left: 4 } } } } as AnalyzeInput;
  const card = cardOf(input);
  page("streaming-plan-period-sample", "Streaming plan card sample: two-week period", input, renderStreamingCard(card), card);
}
