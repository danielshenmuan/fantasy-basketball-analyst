/**
 * The NBA schedule from the public ESPN scoreboard, in code (issue #168): the same reads as skills/matchup/scripts/games-left.mjs and
 * season-days.mjs, so the Yahoo connector can count games left and pass the day-by-day schedule itself instead of Claude running
 * two scripts and copying their output. Team codes match the analyst's data file.
 */
const FIX: Record<string, string> = { WSH: "WAS", NY: "NYK", GS: "GSW", NO: "NOP", SA: "SAS", UTAH: "UTA" };
export type TodayState = "not_started" | "in_progress" | "final" | "no_games";
export type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface ScheduleSource {
  /** Teams playing on each day from..to (inclusive); days with no game are left out. */
  days(from: string, to: string): Promise<Record<string, string[]>>;
  /** Games each team plays from..to, and the state of today's games when `today` is in the range. */
  gamesLeft(from: string, to: string, today: string): Promise<{ games: Record<string, number>; today?: { date: string; state: TodayState } }>;
}

const dates = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  if (out.length > 400) throw new Error("range longer than 400 days");
  return out;
};

export function espnSchedule(fetcher: Fetcher = (u) => fetch(u, { signal: AbortSignal.timeout(20000) })): ScheduleSource {
  type Event = { status?: { type?: { state?: string } }; competitions?: { competitors?: { team: { abbreviation: string } }[] }[] };
  const events = async (date: string): Promise<Event[]> => {
    const res = await fetcher(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll("-", "")}`);
    if (!res.ok) throw new Error(`schedule request failed for ${date}: ${res.status}`);
    return ((await res.json()) as { events?: Event[] }).events ?? [];
  };
  const teamsOf = (e: Event) => (e.competitions?.[0]?.competitors ?? []).map((c) => FIX[c.team.abbreviation] ?? c.team.abbreviation);
  return {
    async days(from, to) {
      const out: Record<string, string[]> = {};
      for (const d of dates(from, to)) {
        const teams = new Set((await events(d)).flatMap(teamsOf));
        if (teams.size) out[d] = [...teams].sort();
      }
      return out;
    },
    async gamesLeft(from, to, today) {
      const games: Record<string, number> = {};
      let state: TodayState | undefined;
      for (const d of dates(from, to)) {
        const ev = await events(d);
        if (d === today) {
          const st = ev.map((e) => e.status?.type?.state);
          state = st.length === 0 ? "no_games" : st.every((x) => x === "post") ? "final" : st.every((x) => x === "pre") ? "not_started" : "in_progress";
        }
        for (const e of ev) for (const t of teamsOf(e)) games[t] = (games[t] ?? 0) + 1;
      }
      return { games, ...(state ? { today: { date: today, state } } : {}) };
    },
  };
}
