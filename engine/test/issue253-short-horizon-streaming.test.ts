import { describe, expect, test } from "bun:test";
import fx from "./fixtures/players-2025-26.json";
import { analyze, type PlayerSeason, type Snapshot } from "../src";
import { addDays } from "../src/availability";
import { renderStreamingCard } from "../src/card-streaming";

/**
 * Issue #253: a short-horizon pickup. Today is Friday (day 4) and adds play from the next day, so the pickup can play Saturday
 * (day 5, tomorrow) and Sunday (day 6, the day after). The roster's teams (A1 to A3) play Mon, Wed, Fri, so every slot is open on
 * the weekend. Free agents: T5 plays only tomorrow, T6 only the day after, TX only today (too late for an add made today).
 * FULL (the second roster) plays every day, so ten starters fill every slot on the days the pickup could play.
 */
const fixture = fx.players as unknown as PlayerSeason[];
const TEAMS = ["A1", "A2", "A3", "T5", "T6", "TX", "FULL"];
const sched: Record<string, number[]> = { A1: [0, 2, 4], A2: [0, 2, 4], A3: [0, 2, 4], T5: [1, 5], T6: [1, 6], TX: [1, 4], FULL: [0, 1, 2, 3, 4, 5, 6] };
const day = (n: number) => addDays("2026-11-23", n);
const days: Record<string, string[]> = {};
for (let i = 0; i < 7; i++) days[day(i)] = TEAMS.filter((t) => sched[t]!.includes(i));
const ext = (a: PlayerSeason["averages"]) => ({ ...a, oreb: a.reb * 0.25, dreb: a.reb * 0.75, pf: 2.1, fg3a: a.fg3m / 0.36, dd_rate: 0.1, td_rate: 0, min: 30 });
const snapshot: Snapshot = {
  version: 1, generated_at: "2026-11-23T12:00:00Z", reference_season: "2025-26",
  players: fixture.map((p, i) => ({ id: p.player_id, name: p.name, team: TEAMS[i % TEAMS.length], seasons: [{ season: "2025-26", gp: p.gp, mpg: p.mpg, averages: ext(p.averages) }] })),
  schedule: { source: "test", days },
};
const teamOf = (i: number) => TEAMS[i % TEAMS.length]!;
const rank = fixture.map((p, i) => ({ i, v: p.averages.pts + p.averages.reb + p.averages.ast })).sort((a, b) => b.v - a.v).map((x) => x.i);
const nm = (i: number) => fixture[i]!.name;
const pick = (team: string, from: number, n: number) => rank.filter((i) => teamOf(i) === team).slice(from, from + n).map((i) => ({ name: nm(i) }));
const openRoster = [...pick("A1", 5, 5), ...pick("A2", 5, 4), ...pick("A3", 5, 4)];
const fullRoster = [...pick("FULL", 0, 10), ...pick("FULL", 70, 3)];
const opponent = [...pick("A1", 20, 5), ...pick("A2", 20, 4), ...pick("A3", 20, 4)];
const a = pick("T6", 10, 1)[0]!; // no game tomorrow, plays the day after
const b = pick("T5", 10, 1)[0]!; // plays tomorrow, not the day after
const x = pick("TX", 10, 1)[0]!; // plays only today
// Weak players on the same teams: below every player on the full roster, so they would only sit.
const aw = pick("T6", 60, 1)[0]!, bw = pick("T5", 60, 1)[0]!;
const run = (roster: { name: string }[], stream: object) =>
  analyze({ league: { teams: 12, roster_spots: 13, lineup_lock: "daily", format: "h2h_each_category", adds_effective: "next_day" }, roster, as_of: day(4),
    matchup: { week_start: day(0), weeks: 800, lineup_slots: 10, opponent, daily: { stream: { top: 5, ...stream } } } } as never, snapshot).matchup!;

describe("issue #253: short-horizon streaming uses the exact dates left", () => {
  test("a pickup with no game tomorrow but one the day after is checked and kept, and so is the converse", () => {
    const s = run(openRoster, { candidates: [a, b, x], adds_left: 2 }).daily!.streaming!;
    const ma = s.moves.find((m) => m.add === a.name)!;
    const mb = s.moves.find((m) => m.add === b.name)!;
    expect(ma.days_played).toEqual([day(6)]);
    expect(ma.next_game).toBe(day(6));
    expect(mb.days_played).toEqual([day(5)]);
    expect(mb.next_game).toBe(day(5));
    // Today's game is gone for an add made today: he is the only one with no game left, and he is not listed.
    expect(s.moves.some((m) => m.add === x.name)).toBe(false);
    expect(s.schedule_check).toEqual({ from: day(5), to: day(6), checked: 3, with_games: 2, no_games: [x.name] });
  }, 120000);

  test("the streaming card shows when each pickup next plays", () => {
    const m = run(openRoster, { candidates: [a, b], adds_left: 2 });
    const html = renderStreamingCard(m.streaming_card!);
    expect(html).toContain("Next game");
  }, 120000);

  test("no candidate has a game left: the reason is the schedule, not the projection", () => {
    const s = run(openRoster, { candidates: [x], adds_left: 2 }).daily!.streaming!;
    expect(s.moves).toEqual([]);
    expect(s.no_move!.reason).toBe("no_games");
    expect(s.no_move!.text).toBe(`None of the 1 available player checked has a game from Sat Nov 28 to Sun Nov 29, the days an add made today can play.`);
  }, 120000);

  test("candidates have games but none helps: the reason says so, and the best schedule-eligible options are still listed", () => {
    const m = run(fullRoster, { candidates: [aw, bw, x], adds_left: 2 });
    const s = m.daily!.streaming!;
    expect(s.no_move!.reason).toBe("no_gain");
    expect(s.no_move!.text).toContain("2 of the 3 available players checked have a game from Sat Nov 28 to Sun Nov 29");
    expect(s.no_move!.text).toContain("your lineup is already full on the days they play");
    expect(s.moves.map((mv) => mv.add).sort()).toEqual([aw.name, bw.name].sort());
    const card = m.streaming_card!;
    expect(card.none).toBe(s.no_move!.text);
    expect(card.closest!.map((c) => c.add).sort()).toEqual([aw.name, bw.name].sort());
    expect(card.closest!.every((c) => c.next_game === day(5) || c.next_game === day(6))).toBe(true);
    expect(renderStreamingCard(card)).toContain("Closest options");
  }, 120000);

  test("adds left with no pickup that helps: the output says the adds do not carry over, never to keep one", () => {
    const s = run(fullRoster, { candidates: [aw, bw], adds_left: 2 }).daily!.streaming!;
    expect(s.no_move!.adds_note).toBe("Adds left this week do not carry over to next week.");
    expect(JSON.stringify(s)).not.toMatch(/save (your|an|the) add|hold (an|your|the) add|next week's add/i);
  }, 120000);

  test("no adds left: the reason is the add limit", () => {
    const s = run(openRoster, { candidates: [a, b], adds_left: 0 }).daily!.streaming!;
    expect(s.no_move!.reason).toBe("no_adds");
    expect(s.no_move!.adds_note).toBeUndefined();
  }, 120000);
});
