/**
 * Issue #118: ESPN's published return dates for players the host lists as out with no date.
 *
 * Yahoo's API gives no expected return date (checked live Dec 17 2026), so the nightly snapshot carries ESPN's injury feed. A
 * player the request has out (OUT / O / INJ / IL tag, or in an IL slot) with no `return_date` takes ESPN's date when ESPN has
 * one for the same player and it is after the day analysed. Out-for-season players, a date the user gave and a date already
 * past are left as they are. Every date used is said as "ESPN return date" (Daniel, Dec 17): it is ESPN's figure, not ours.
 */
import { outForSeason, outNoDate, shortDate } from "./availability";
import type { PlayerRef } from "./analyze";
import { resolvePlayer, type Snapshot } from "./snapshot";

export interface EspnReturn { name: string; return_date: string }

/** True for a player the engine counts out with no date: the same rule as the outlook's "no date" (analyze.ts). */
const outWithoutDate = (r: PlayerRef): boolean =>
  !r.return_date && !outForSeason(r.injury) && (outNoDate(r.injury, r.return_date) || r.status === "IL");

/**
 * The request with ESPN's return date on every out-without-date player ESPN dates after `asOf`, and the players it set.
 * The request is copied, never changed in place. Players are matched by the data file's id (ESPN entries by name and team).
 */
export function withEspnReturnDates<T extends object>(input: T, snapshot: Snapshot, asOf: string): { input: T; used: EspnReturn[] } {
  const feed = snapshot.injuries?.players;
  if (!feed?.length) return { input, used: [] };
  const byId = new Map<number, string>();
  for (const e of feed) {
    if (!e.return_date || !/^\d{4}-\d{2}-\d{2}$/.test(e.return_date) || e.return_date <= asOf) continue;
    let h = resolvePlayer(e.team ? `${e.name} ${e.team}` : e.name, snapshot.players);
    if (h.status !== "matched") h = resolvePlayer(e.name, snapshot.players);
    if (h.status === "matched") byId.set(h.player.id, e.return_date);
  }
  if (!byId.size) return { input, used: [] };
  const used = new Map<string, EspnReturn>();
  const copy = structuredClone(input);
  const visit = (x: unknown): void => {
    if (Array.isArray(x)) { for (const v of x) visit(v); return; }
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    if (typeof o.name === "string" && (o.injury !== undefined || o.status !== undefined) && outWithoutDate(o as unknown as PlayerRef)) {
      const h = resolvePlayer(o.name, snapshot.players);
      const d = h.status === "matched" ? byId.get(h.player.id) : undefined;
      if (d) { o.return_date = d; used.set(o.name.toLowerCase(), { name: o.name, return_date: d }); }
    }
    for (const v of Object.values(o)) if (v && typeof v === "object") visit(v);
  };
  visit(copy);
  return { input: copy, used: [...used.values()] };
}

/** The line said on the output and its cards: "ESPN return date: X Dec 26, Y Jan 7 (ESPN injury report as of Dec 18)." */
export function espnReturnLine(used: EspnReturn[], snapshot: Snapshot): string | undefined {
  if (!used.length) return undefined;
  const asOf = snapshot.injuries?.fetched_at?.slice(0, 10);
  const list = used.map((u) => `${u.name} ${shortDate(u.return_date)}`).join(", ");
  return `ESPN return date used for ${list} (Yahoo gives no return date; ESPN injury report${asOf ? ` as of ${shortDate(asOf)}` : ""}).`;
}
