/**
 * ANA-144: the read tools run without the local connector (no files, no sign-in, no local listener), so the hosted
 * connector on the League History site can serve them with its own signed-in Getter.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ATTRIBUTION, READ_TOOLS, runReadTool, type Getter } from "../src/yahoo/read-tools";
import { TOOLS } from "../src/yahoo/tools";

describe("issue #144: read tools without the local connector", () => {
  test("read-tools.ts imports nothing that keeps files, signs in or listens", () => {
    const src = readFileSync(new URL("../src/yahoo/read-tools.ts", import.meta.url), "utf8");
    const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    for (const bad of ["./session", "./loopback", "./broker", "./tools", "node:fs", "node:http", "node:os", "node:url"]) expect(imports).not.toContain(bad);
  });

  test("every read tool reads Yahoo; the local connector lists them in the same order, between sign-in and status alerts", () => {
    expect(READ_TOOLS.every((t) => t.yahoo)).toBe(true);
    const names = TOOLS.map((t) => t.name);
    const local = ["yahoo_connection", "yahoo_sign_in", "yahoo_finish_sign_in", "yahoo_sign_out"];
    expect(names).toEqual([...local, ...READ_TOOLS.map((t) => t.name), "yahoo_status_changes"]);
    for (const n of [...local, "yahoo_status_changes"]) expect(READ_TOOLS.some((t) => t.name === n)).toBe(false);
  });

  test("runReadTool answers through the given Getter and adds the attribution", async () => {
    const asked: string[] = [];
    const y: Getter = {
      async get<T>(path: string): Promise<T> {
        asked.push(path);
        return { fantasy_content: { users: { user: { games: { game: { teams: { team: [] }, leagues: { league: [] } } } } } } } as T;
      },
    };
    const out = await runReadTool("yahoo_my_teams", {}, y);
    expect(out.attribution).toBe(ATTRIBUTION);
    expect(out.teams).toEqual([]);
    expect(asked.length).toBe(2);
  });

  test("runReadTool refuses a local-only tool", async () => {
    const y: Getter = { async get<T>(): Promise<T> { throw new Error("no call expected"); } };
    await expect(runReadTool("yahoo_sign_out", {}, y)).rejects.toThrow("Unknown tool");
    await expect(runReadTool("yahoo_status_changes", { team_key: "466.l.1.t.1" }, y)).rejects.toThrow("Unknown tool");
  });
});
