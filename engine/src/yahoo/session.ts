/**
 * Yahoo-linked mode: where the connector finds the Yahoo app keys and keeps the user's sign-in, on the user's own machine only.
 *
 * - App keys: YAHOO_CLIENT_ID / YAHOO_CLIENT_SECRET (or YAHOO_CONSUMER_KEY / YAHOO_CONSUMER_SECRET) in the environment, else
 *   `~/.fantasy-analyst/yahoo-app.json` ({"client_id","client_secret"}). Never in the repository.
 * - Sign-in: `~/.fantasy-analyst/yahoo-token.json`, written with mode 600 by the sign-in tools. YAHOO_OAUTH2_FILE may point at
 *   an existing token file with a refresh_token (for example nba_api's yahoo_oauth2.json); it is only read, never written.
 * - Status alerts: `~/.fantasy-analyst/yahoo-status.json`, the user's own players' status codes from the last check. An entry
 *   older than 30 days is ignored and replaced (Yahoo agreement: AI outputs with Yahoo data are not kept past 30 days).
 * FANTASY_ANALYST_HOME moves the folder (tests).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { YahooTokens } from "./vendor/client";

export const home = (): string => process.env.FANTASY_ANALYST_HOME || join(homedir(), ".fantasy-analyst");
const tokenPath = () => join(home(), "yahoo-token.json");
const appPath = () => join(home(), "yahoo-app.json");
export const statusPath = (): string => join(home(), "yahoo-status.json");

export interface AppKeys { clientId: string; clientSecret: string; source: "environment" | "file" }

export function appKeys(): AppKeys | null {
  const id = process.env.YAHOO_CLIENT_ID || process.env.YAHOO_CONSUMER_KEY;
  const secret = process.env.YAHOO_CLIENT_SECRET || process.env.YAHOO_CONSUMER_SECRET;
  if (id && secret) return { clientId: id, clientSecret: secret, source: "environment" };
  const f = readJson<{ client_id?: string; client_secret?: string }>(appPath());
  if (f?.client_id && f?.client_secret) return { clientId: f.client_id, clientSecret: f.client_secret, source: "file" };
  return null;
}

function readJson<T>(path: string): T | null {
  try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return null; }
}

export function writePrivate(path: string, data: unknown): void {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* Windows */ }
}

/** `via`: "site" when the League History site exchanged the code (no app keys on this computer), else "app". */
export interface StoredSignIn { tokens: YahooTokens; source: "own" | "external"; via: "site" | "app" }

/** The saved sign-in, or one read from YAHOO_OAUTH2_FILE. Null when the user has not signed in. */
export function loadSignIn(): StoredSignIn | null {
  const own = readJson<YahooTokens & { via?: "site" | "app" }>(tokenPath());
  if (own?.refresh_token) {
    const { via, ...tokens } = own;
    return { tokens: { ...tokens, expires_at: tokens.expires_at ?? 0 }, source: "own", via: via === "site" ? "site" : "app" };
  }
  const ext = process.env.YAHOO_OAUTH2_FILE;
  if (ext) {
    const t = readJson<{ access_token?: string; refresh_token?: string }>(ext);
    // Its access token's age is unknown: expires_at 0 makes the client refresh before its first call.
    if (t?.refresh_token) return { tokens: { access_token: t.access_token ?? "", refresh_token: t.refresh_token, expires_at: 0 }, source: "external", via: "app" };
  }
  return null;
}

/** Keeps the user's own sign-in (never writes over YAHOO_OAUTH2_FILE). */
export function saveSignIn(tokens: YahooTokens, via: "site" | "app" = "app"): void {
  writePrivate(tokenPath(), { ...tokens, via });
}

export function signOut(): string[] {
  const gone: string[] = [];
  for (const p of [tokenPath(), statusPath()]) if (existsSync(p)) { rmSync(p); gone.push(p); }
  return gone;
}

export function readStatus<T>(): T | null {
  return readJson<T>(statusPath());
}
