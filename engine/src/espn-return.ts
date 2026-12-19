/**
 * Issue #118: ESPN's published return dates for players the host lists as out with no date.
 *
 * Yahoo's API gives no expected return date (checked live Dec 17 2026), so the nightly snapshot carries ESPN's injury feed. A
 * player the request has out (OUT / O / INJ / IL tag, or in an IL slot) with no `return_date` takes ESPN's date when ESPN has
 * one for the same player and it is after the day analysed. Out-for-season players, a date the user gave and a date already
 * past are left as they are. Every date used is said as "ESPN return date" (Daniel, Dec 17): it is ESPN's figure, not ours.
 */
import { outForSeason, outNoDate, shortDate } from "./availability";
import type { SnapshotInjury } from "./snapshot";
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

// ---- status for players that came with none (ANA-206 / DATA-95, Daniel's decision Dec 19) ----------------------------------

/**
 * Daniel (Dec 19): the league host's live status wins whenever the call read it (a Yahoo-linked call: `host_status`), so the app
 * shows the same Q, D or Out as the user's Yahoo app; the nightly ESPN table only adds return dates (above). A call that did not
 * read the host (a pasted roster, a browser fallback with no tags) takes ESPN's status for every player who came with none, so a
 * player has the same status however the call got its roster. A tag the request gives, an IL slot, a return date or a `plays`
 * answer is never changed, and a user scenario still wins.
 */
export interface EspnStatus { name: string; injury: string; return_date?: string }

/** ESPN's fantasy abbreviation when it has one, else its status words, as a host tag the engine reads. Null: not a status. */
export function espnTag(e: Pick<SnapshotInjury, "status" | "fantasy_status">): string | null {
  const f = (e.fantasy_status ?? "").trim().toUpperCase();
  if (f) return f;
  const s = (e.status ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/season/.test(s)) return "OFS";
  if (s === "out") return "OUT";
  if (s === "doubtful") return "D";
  if (s === "questionable") return "Q";
  if (s === "probable") return "P";
  if (/day.?to.?day/.test(s)) return "DTD";
  if (/suspen/.test(s)) return "SUSP";
  return null;
}

const SKIP_KEYS = new Set(["scenarios", "availability", "league"]);

export function withEspnStatuses<T extends object>(input: T, snapshot: Snapshot, asOf: string): { input: T; used: EspnStatus[] } {
  if ((input as { host_status?: boolean }).host_status) return { input, used: [] };
  const feed = snapshot.injuries?.players;
  if (!feed?.length) return { input, used: [] };
  const byId = new Map<number, { tag: string; date?: string }>();
  for (const e of feed) {
    const tag = espnTag(e);
    if (!tag) continue;
    let h = resolvePlayer(e.team ? `${e.name} ${e.team}` : e.name, snapshot.players);
    if (h.status !== "matched") h = resolvePlayer(e.name, snapshot.players);
    if (h.status !== "matched") continue;
    const date = e.return_date && /^\d{4}-\d{2}-\d{2}$/.test(e.return_date) && e.return_date > asOf ? e.return_date : undefined;
    byId.set(h.player.id, { tag, ...(date ? { date } : {}) });
  }
  if (!byId.size) return { input, used: [] };
  const used = new Map<string, EspnStatus>();
  const copy = structuredClone(input);
  const visit = (x: unknown): void => {
    if (Array.isArray(x)) { for (const v of x) visit(v); return; }
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    if (typeof o.name === "string" && o.injury === undefined && o.status !== "IL" && o.return_date === undefined && o.plays === undefined) {
      const h = resolvePlayer(o.name, snapshot.players);
      const st = h.status === "matched" ? byId.get(h.player.id) : undefined;
      if (st) {
        o.injury = st.tag;
        if (st.date) o.return_date = st.date;
        used.set(o.name.toLowerCase(), { name: o.name, injury: st.tag, ...(st.date ? { return_date: st.date } : {}) });
      }
    }
    for (const [k, v] of Object.entries(o)) if (v && typeof v === "object" && !SKIP_KEYS.has(k)) visit(v);
  };
  visit(copy);
  return { input: copy, used: [...used.values()] };
}

const TAG_WORDS: Record<string, string> = { OUT: "out", O: "out", OFS: "out for the season", D: "doubtful", Q: "questionable", P: "probable", GTD: "game-time decision", DTD: "day-to-day", SUSP: "suspended" };

/** The line said on the output: "ESPN injury status used for X (out, back Dec 26), Y (day-to-day): no status came with them (...)". */
export function espnStatusLine(used: EspnStatus[], snapshot: Snapshot): string | undefined {
  if (!used.length) return undefined;
  const asOf = snapshot.injuries?.fetched_at?.slice(0, 10);
  const list = used.map((u) => `${u.name} (${TAG_WORDS[u.injury] ?? u.injury}${u.return_date ? `, ESPN return date ${shortDate(u.return_date)}` : ""})`).join(", ");
  return `ESPN injury status used for ${list}: no status came with ${used.length === 1 ? "this player" : "these players"} from the league (ESPN injury report${asOf ? ` as of ${shortDate(asOf)}` : ""}).`;
}
