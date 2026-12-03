/**
 * Writes the outlook card samples in docs/cards: a request and the rendered card page, with a move and without one. A 12-team
 * nine-category league, rosters drafted from the snapshot (best by points + rebounds + assists, snake order), so the names
 * are real; the NBA Cup and All-Star weeks are two-week periods.
 *
 * Run:  bun scripts/outlook-card-samples.ts snapshot.json
 * Snapshot: https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyzeLeague, type AnalyzeInput } from "../src/analyze";
import { addDays } from "../src/availability";
import { renderOutlookCard } from "../src/card-outlook";
import type { Snapshot } from "../src/snapshot";

const snapshot = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Snapshot;
const out = new URL("../../docs/cards/", import.meta.url).pathname;
const latest = (p: Snapshot["players"][number]) => p.seasons[p.seasons.length - 1]!;
const pool = snapshot.players
  .filter((p) => latest(p).gp >= 20)
  .sort((a, b) => { const x = latest(a).averages, y = latest(b).averages; return y.pts + y.reb + y.ast - (x.pts + x.reb + x.ast); });

function draft(teams: number, spots: number): string[][] {
  const rosters: string[][] = Array.from({ length: teams }, () => []);
  let i = 0;
  for (let r = 0; r < spots; r++)
    for (let k = 0; k < teams; k++) rosters[r % 2 === 0 ? k : teams - 1 - k]!.push(pool[i++]!.name);
  return rosters;
}

const NAMES = ["Downtown Dribblers", "Glass Cleaners", "Fast Break Fund", "Splash Zone", "Paint Protectors", "Bench Mob", "Triple Threat", "Pick and Roll Call", "Full Court Press", "And One", "Box Out Boys", "Corner Three"];
const ME = 7;
const twelve = draft(12, 13);
const RECORDS: [number, number][] = [[7, 1], [6, 2], [6, 2], [5, 3], [5, 3], [4, 4], [4, 4], [5, 3], [3, 5], [3, 5], [2, 6], [2, 6]];
const TB = [52, 47, 45, 44, 40, 37, 36, 42, 31, 30, 26, 22];
const periods = [{ start: "2026-11-30", end: "2026-12-13" }, { start: "2027-02-08", end: "2027-02-21" }];

// Remaining regular season: Dec 14 to the week of Mar 8, with the All-Star period listed once, by its first Monday.
const mondays: string[] = [];
for (let d = "2026-12-14"; d <= "2027-03-08"; d = addDays(d, 7)) if (d !== "2027-02-15") mondays.push(d);
const opponents = Array.from({ length: 12 }, (_, i) => i).filter((i) => i !== ME);
const remaining = mondays.map((week_start, k) => {
  const o = opponents[k % opponents.length]!;
  return { week_start, opponent_name: NAMES[o]!, opponent: twelve[o]!.map((name) => ({ name })) };
});

function write(name: string, title: string, input: AnalyzeInput) {
  const o = analyzeLeague(input, snapshot);
  const card = o.outlook!.card!;
  writeFileSync(`${out}${name}-request.json`, JSON.stringify(input) + "\n");
  writeFileSync(`${out}${name}.html`,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{margin:0;padding:24px;background:#fafaf8}@media (prefers-color-scheme:dark){body{background:#141413}}</style></head><body>\n` +
    renderOutlookCard(card) + "\n</body></html>\n");
  console.log(name, JSON.stringify(card));
}

const request = (move?: AnalyzeInput["outlook"] extends infer T ? T extends { move?: infer M } ? M : never : never): AnalyzeInput => ({
  league: { teams: 12, roster_spots: 13, matchup_periods: periods }, team_name: NAMES[ME], seed: 1,
  roster: twelve[ME]!.map((name) => ({ name })),
  outlook: {
    record: { wins: RECORDS[ME]![0], losses: RECORDS[ME]![1], tiebreak_value: TB[ME] },
    remaining,
    playoffs: { teams: 6, first_week: "2027-03-15", tiebreaker: "total category wins" },
    standings: opponents.map((i) => ({ team: NAMES[i]!, wins: RECORDS[i]![0], losses: RECORDS[i]![1], tiebreak_value: TB[i] })),
    weeks: 1000, runs: 5000,
    ...(move ? { move } : {}),
  },
});

write("outlook-sample", "Outlook card sample", request());
// The move: the roster's last player for the best player no one drafted.
const free = pool[12 * 13]!.name;
write("outlook-move-sample", "Outlook card sample: with a move", request({ add: { name: free }, drop: twelve[ME]![12]! }));
