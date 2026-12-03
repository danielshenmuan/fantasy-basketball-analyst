import fx from "./fixtures/players-2025-26.json";
import type { PlayerSeason, Snapshot } from "../src";

/**
 * Issue #40 fixture: six teams on two staggered schedules. "Early" teams (E1-E3) play Monday, Wednesday, Friday; "late" teams
 * (L1-L3) play Tuesday, Thursday, Saturday, Sunday. A roster whose ten best players are all on early teams has every slot
 * idle on the late days, so a bench player from a late team plays every one of his games in a counted slot.
 */
export const fixture = fx.players as unknown as PlayerSeason[];
export const EARLY = ["E1", "E2", "E3"], LATE = ["L1", "L2", "L3"];
const TEAMS = [...EARLY, ...LATE];
export const day = (n: number) => new Date(Date.UTC(2026, 10, 23 + n)).toISOString().slice(0, 10);
const days: Record<string, string[]> = {};
for (let i = 0; i < 14; i++) days[day(i)] = [0, 2, 4].includes(i % 7) ? EARLY : LATE;
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: Math.min(0.9, a.reb * a.pts / 400), td_rate: a.ast > 7 ? 0.05 : 0, min: 30 });
export const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
export const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: teamOf(i), seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
export const nm = (i: number) => fixture[i]!.name;
const proxy = (a: PlayerSeason["averages"]) => a.pts + a.reb + 1.5 * a.ast + 3 * a.stl + 3 * a.blk + 1.5 * a.fg3m - 1.5 * a.turnovers;
const rank = fixture.map((p, i) => ({ i, v: proxy(p.averages) })).sort((a, b) => b.v - a.v).map((x) => x.i);
const early = rank.filter((i) => EARLY.includes(teamOf(i))), late = rank.filter((i) => LATE.includes(teamOf(i)));
/** Ten good starters, all on early teams. */
export const starters = early.slice(15, 25);
/** Three bench players on early teams: in a daily league they never get a counted slot (the starters fill every early day). */
export const earlyBench = early.slice(75, 78);
/** Late-team players a little below the starters: bench in the weekly model, idle-day starters in the daily one. */
export const lateBench = late.slice(65, 71);
/** The other team: ten starters from late teams and three bench players. */
export const other = [...late.slice(15, 25), ...lateBench.slice(0, 3)];
export const free = [...late.slice(80, 90), ...early.slice(80, 84)];
export const mine = [...starters, ...earlyBench];
/** A late-team player above replacement level but below every starter: bench in the weekly model; in a daily one he plays all four idle days. */
export const sweetener = late[90]!;
export const ref = (i: number) => ({ name: nm(i) });
