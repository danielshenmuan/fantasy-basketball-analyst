import { readFileSync, realpathSync } from "node:fs";
import type { Snapshot, SnapshotInjury } from "./snapshot";

const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };

/** One player of player_status.json (DATA-95), the ESPN status table written beside the snapshot. */
export interface StatusRow {
  player_id: number; espn_id?: number | null; name: string | null; team: string | null; status: string;
  status_raw?: string | null; fantasy_status?: string | null; return_date?: string | null; body_part?: string | null; reported_at?: string | null;
}
export interface StatusDoc { version: number; source: string; as_of: string; kind?: string; players: StatusRow[] }

/** The status table is used only while it is at most this old (it is rewritten nightly and twice on game days). */
export const STATUS_MAX_AGE_HOURS = 36;

/**
 * ANA-206 / DATA-95 (Daniel, Dec 20): the engine's ESPN injury list comes from player_status.json when that file is newer than
 * the snapshot's own `injuries` block, so the game-day refreshes (afternoon and about an hour before the first game) reach the
 * analysis. The table's listed players (everyone but HEALTHY) become the same `injuries` block the snapshot carries, so every
 * rule built on it is unchanged: Yahoo's live status still wins whenever the call read it, ESPN fills return dates and the
 * status of players who came with none. An old, empty or malformed file is ignored. The snapshot is copied, never changed.
 */
export function withStatusTable(snapshot: Snapshot, doc: StatusDoc | null | undefined, now: Date = new Date()): Snapshot {
  if (!doc || doc.source !== "espn" || !Array.isArray(doc.players) || !doc.players.length || typeof doc.as_of !== "string") return snapshot;
  const asOf = Date.parse(doc.as_of);
  if (!Number.isFinite(asOf) || asOf > now.getTime() + 5 * 60_000 || now.getTime() - asOf > STATUS_MAX_AGE_HOURS * 3_600_000) return snapshot;
  const current = snapshot.injuries?.fetched_at ? Date.parse(snapshot.injuries.fetched_at) : NaN;
  if (Number.isFinite(current) && current >= asOf) return snapshot;
  const players: SnapshotInjury[] = doc.players
    .filter((p) => p && typeof p.name === "string" && p.name && p.status !== "HEALTHY")
    .map((p) => ({
      name: p.name as string, team: p.team ?? null, espn_id: p.espn_id != null ? String(p.espn_id) : null,
      status: p.status_raw ?? null, fantasy_status: p.fantasy_status ?? null, return_date: p.return_date ?? null,
      body_part: p.body_part ?? null, reported: p.reported_at ?? null,
    }));
  // A table with nobody injured is a failed refresh (ESPN's list is never empty in season): keep the snapshot's own list.
  if (!players.length) return snapshot;
  return { ...snapshot, injuries: { source: "espn", fetched_at: doc.as_of, players } };
}

/** player_status.json beside a downloaded snapshot.json; null for any other source. */
export const statusUrlFor = (src: string): string | null =>
  src.startsWith("https://") && src.endsWith("/snapshot.json") ? src.slice(0, -"snapshot.json".length) + "player_status.json" : null;

async function fetchStatus(url: string | null): Promise<StatusDoc | null> {
  if (!url) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    return r.ok ? ((await r.json()) as StatusDoc) : null;
  } catch {
    return null;   // the table is optional: the snapshot's own injury list stands
  }
}

/**
 * Downloads the data, or reads a file. Issue #75: when the download fails, falls back to the copy bundled with the plugin
 * (`bundledPath`) and says so. Shared by analyze.mjs and the Yahoo connector, which runs the same analysis in-process (#168).
 * A downloaded snapshot also takes the newer ESPN status table beside it (withStatusTable), read at the same time.
 */
export async function loadSnapshot(src: string, bundledPath: string): Promise<{ snapshot: Snapshot; bundled: boolean }> {
  if (!src.startsWith("https://")) return { snapshot: JSON.parse(readFileSync(src, "utf8")) as Snapshot, bundled: same(src, bundledPath) };
  const status = fetchStatus(statusUrlFor(src));
  try {
    const r = await fetch(src, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`could not download the snapshot (HTTP ${r.status})`);
    const snapshot = (await r.json()) as Snapshot;
    return { snapshot: withStatusTable(snapshot, await status), bundled: false };
  } catch (e) {
    let local: Snapshot;
    try { local = JSON.parse(readFileSync(bundledPath, "utf8")) as Snapshot; } catch { throw e; }
    return { snapshot: local, bundled: true };
  }
}
