import { readFileSync, realpathSync } from "node:fs";
import type { Snapshot } from "./snapshot";

const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };

/**
 * Downloads the data, or reads a file. Issue #75: when the download fails, falls back to the copy bundled with the plugin
 * (`bundledPath`) and says so. Shared by analyze.mjs and the Yahoo connector, which runs the same analysis in-process (#168).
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
