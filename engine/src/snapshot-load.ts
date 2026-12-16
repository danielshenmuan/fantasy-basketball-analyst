import { readFileSync, realpathSync } from "node:fs";
import type { Snapshot } from "./snapshot";

/** The live data file, refreshed every night. */
export const SNAPSHOT_URL = "https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json";
const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };

/**
 * Downloads the data, or reads a file. Issue #75: when the download fails, falls back to `bundledPath` (the copy that ships with
 * the plugin) and says so.
 */
export async function loadSnapshot(src: string, bundledPath: string): Promise<{ snapshot: Snapshot; bundled: boolean }> {
  if (!src.startsWith("https://")) return { snapshot: JSON.parse(readFileSync(src, "utf8")) as Snapshot, bundled: same(src, bundledPath) };
  try {
    const r = await fetch(src, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`could not download the snapshot (HTTP ${r.status})`);
    return { snapshot: (await r.json()) as Snapshot, bundled: false };
  } catch (e) {
    let local: Snapshot;
    try { local = JSON.parse(readFileSync(bundledPath, "utf8")) as Snapshot; } catch { throw e; }
    return { snapshot: local, bundled: true };
  }
}
