import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Snapshot } from "../src";
import { withEspnStatuses } from "../src/espn-return";
import { loadSnapshot, statusUrlFor, withStatusTable, type StatusDoc } from "../src/snapshot-load";

/**
 * ANA-206 / DATA-95 (Daniel, Dec 20): the ESPN status table (player_status.json, nightly plus two game-day refreshes) replaces
 * the snapshot's nightly injury list when it is newer, so the game-day refreshes reach the analysis. Yahoo's live status still wins.
 */
const NOW = new Date("2026-12-20T23:05:00Z");   // 6:05 PM ET, after the pre-game refresh
const snap = (fetched = "2026-12-20T06:20:00Z"): Snapshot => ({
  version: 1, generated_at: "2026-12-20T06:20:00Z", reference_season: "2025-26",
  players: [
    { id: 1, name: "Alpha Guard", team: "BOS", seasons: [] },
    { id: 2, name: "Beta Wing", team: "NYK", seasons: [] },
    { id: 3, name: "Gamma Big", team: "LAL", seasons: [] },
  ],
  injuries: { source: "espn", fetched_at: fetched, players: [{ name: "Alpha Guard", team: "BOS", status: "Day-To-Day", return_date: null }] },
} as unknown as Snapshot);
const doc = (asOf = "2026-12-20T22:00:00Z"): StatusDoc => ({
  version: 1, source: "espn", as_of: asOf, kind: "pregame", players: [
    { player_id: 1, espn_id: 11, name: "Alpha Guard", team: "BOS", status: "OUT", status_raw: "Out", fantasy_status: "OUT", return_date: "2026-12-27", body_part: "Ankle", reported_at: "2026-12-20" },
    { player_id: 2, espn_id: 22, name: "Beta Wing", team: "NYK", status: "HEALTHY", status_raw: null },
    { player_id: 3, espn_id: 33, name: "Gamma Big", team: "LAL", status: "DOUBTFUL", status_raw: "Doubtful", return_date: null },
  ],
});

describe("withStatusTable", () => {
  test("a newer table becomes the injury list: listed players only, ESPN's own fields", () => {
    const s = withStatusTable(snap(), doc(), NOW);
    expect(s.injuries?.fetched_at).toBe("2026-12-20T22:00:00Z");
    expect(s.injuries?.players).toEqual([
      { name: "Alpha Guard", team: "BOS", espn_id: "11", status: "Out", fantasy_status: "OUT", return_date: "2026-12-27", body_part: "Ankle", reported: "2026-12-20" },
      { name: "Gamma Big", team: "LAL", espn_id: "33", status: "Doubtful", fantasy_status: null, return_date: null, body_part: null, reported: null },
    ]);
  });
  test("the snapshot is copied, never changed", () => {
    const s0 = snap();
    withStatusTable(s0, doc(), NOW);
    expect(s0.injuries?.players[0]?.status).toBe("Day-To-Day");
  });
  test("ignored when not newer, too old, from the future, empty, not ESPN or malformed", () => {
    const s0 = snap("2026-12-20T22:30:00Z");
    expect(withStatusTable(s0, doc(), NOW)).toBe(s0);                                       // snapshot list is newer
    const s1 = snap();
    expect(withStatusTable(s1, doc("2026-12-18T22:00:00Z"), NOW)).toBe(s1);                 // over 36 h old
    expect(withStatusTable(s1, doc("2026-12-21T22:00:00Z"), NOW)).toBe(s1);                 // in the future
    expect(withStatusTable(s1, { ...doc(), players: [] }, NOW)).toBe(s1);
    expect(withStatusTable(s1, { ...doc(), source: "yahoo" }, NOW)).toBe(s1);
    expect(withStatusTable(s1, { ...doc(), as_of: "not a time" }, NOW)).toBe(s1);
    expect(withStatusTable(s1, null, NOW)).toBe(s1);
  });
  test("a table with every player healthy is a failed refresh and is ignored (Dec 20 live run)", () => {
    const allHealthy = { ...doc(), players: doc().players.map((p) => ({ ...p, status: "HEALTHY" })) };
    const s = snap();
    expect(withStatusTable(s, allHealthy, NOW)).toBe(s);
  });
  test("a snapshot with no injury list takes the table", () => {
    const s0 = { ...snap(), injuries: undefined } as Snapshot;
    expect(withStatusTable(s0, doc(), NOW).injuries?.players.length).toBe(2);
  });
});

describe("the status rules on the table", () => {
  const roster = [{ name: "Alpha Guard" }, { name: "Beta Wing" }, { name: "Gamma Big" }];
  test("no Yahoo status: the table's game-day status and ESPN return date are used", () => {
    const { input, used } = withEspnStatuses({ roster }, withStatusTable(snap(), doc(), NOW), "2026-12-20");
    expect(input.roster[0]).toMatchObject({ injury: "OUT", return_date: "2026-12-27" });
    expect(input.roster[1]).toEqual({ name: "Beta Wing" });                                  // HEALTHY: nothing added
    expect(input.roster[2]).toMatchObject({ injury: "D" });
    expect(used.length).toBe(2);
  });
  test("a Yahoo-linked call keeps Yahoo's live status", () => {
    const { input, used } = withEspnStatuses({ host_status: true, roster }, withStatusTable(snap(), doc(), NOW), "2026-12-20");
    expect(used).toEqual([]);
    expect(input.roster[0]).toEqual({ name: "Alpha Guard" });
  });
});

describe("loadSnapshot reads the table beside a downloaded snapshot", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });
  const URL0 = "https://storage.googleapis.com/fantasy-survivors-analyst-data/snapshot.json";
  const respond = (map: Record<string, unknown | number>) => {
    const asked: string[] = [];
    globalThis.fetch = (async (u: string | URL) => {
      const k = String(u); asked.push(k);
      const v = map[k];
      if (typeof v === "number") return new Response("no", { status: v });
      if (v === undefined) throw new Error("network");
      return new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return asked;
  };

  test("statusUrlFor", () => {
    expect(statusUrlFor(URL0)).toBe("https://storage.googleapis.com/fantasy-survivors-analyst-data/player_status.json");
    expect(statusUrlFor("/tmp/snapshot.json")).toBeNull();
    expect(statusUrlFor("https://example.com/data.json")).toBeNull();
  });
  test("a fresh table is applied; a missing table leaves the snapshot as it is", async () => {
    const recent = doc(new Date(Date.now() - 3_600_000).toISOString());
    const statusUrl = statusUrlFor(URL0)!;
    let asked = respond({ [URL0]: snap(new Date(Date.now() - 6 * 3_600_000).toISOString()), [statusUrl]: recent });
    let r = await loadSnapshot(URL0, "");
    expect(asked.sort()).toEqual([statusUrl, URL0].sort());
    expect(r.snapshot.injuries?.fetched_at).toBe(recent.as_of);
    asked = respond({ [URL0]: snap(), [statusUrl]: 404 });
    r = await loadSnapshot(URL0, "");
    expect(r.snapshot.injuries?.players[0]?.status).toBe("Day-To-Day");
    respond({ [URL0]: snap() });                                                             // table fetch throws
    r = await loadSnapshot(URL0, "");
    expect(r.bundled).toBe(false);
  });
  test("the bundled fallback is not mixed with a live table", async () => {
    const dir = mkdtempSync(join(tmpdir(), "snap-"));
    const bundled = join(dir, "snapshot.json");
    writeFileSync(bundled, JSON.stringify(snap()));
    respond({ [statusUrlFor(URL0)!]: doc(new Date().toISOString()) });                        // snapshot download fails
    const r = await loadSnapshot(URL0, bundled);
    expect(r.bundled).toBe(true);
    expect(r.snapshot.injuries?.players[0]?.status).toBe("Day-To-Day");
  });
});
