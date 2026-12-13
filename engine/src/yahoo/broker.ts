/**
 * Yahoo-linked mode without the user's own Yahoo app (Daniel's decision, 2026-12-13): the League History site, which holds our
 * approved app's secret, swaps the user's Yahoo sign-in code for a token and refreshes it. The site stores nothing; the token
 * lives only on the user's computer. The plugin never sees the secret.
 *
 * Site routes (fantasy-league-history): GET /api/plugin/yahoo/start (redirects to Yahoo, then shows the code to paste),
 * POST /api/plugin/yahoo/token {code}, POST /api/plugin/yahoo/refresh {refresh_token}; both answer {access_token, refresh_token,
 * expires_in}. FANTASY_ANALYST_YAHOO_BROKER moves the site (tests, local dev) or turns it off ("off").
 */
import type { YahooTokens } from "./vendor/client";

export const DEFAULT_BROKER = "https://fantasy-league-history-sable.vercel.app";

export function brokerBase(): string | null {
  const v = (process.env.FANTASY_ANALYST_YAHOO_BROKER ?? "").trim();
  if (v.toLowerCase() === "off") return null;
  const base = v || DEFAULT_BROKER;
  return /^https:\/\/[^/\s]+/.test(base) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(base) ? base.replace(/\/+$/, "") : null;
}

export const brokerStartUrl = (base: string): string => `${base}/api/plugin/yahoo/start`;

async function post(base: string, path: string, body: Record<string, string>): Promise<YahooTokens> {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const why = res.status === 401 || res.status === 400 ? "Yahoo refused it (the code was used or expired, or the sign-in was revoked): sign in again" : `HTTP ${res.status}`;
    throw new Error(`Sign-in service: ${why}.`);
  }
  const j = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!j.access_token || !j.refresh_token) throw new Error("Sign-in service: no token in its answer.");
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in ?? 3600) * 1000 };
}

export const brokerExchange = (base: string, code: string): Promise<YahooTokens> => post(base, "/api/plugin/yahoo/token", { code });
export const brokerRefresh = (base: string, refreshToken: string): Promise<YahooTokens> => post(base, "/api/plugin/yahoo/refresh", { refresh_token: refreshToken });

/** Refresh through the site when fewer than 5 minutes are left, so the client never needs the secret during a tool call. */
export async function freshViaBroker(base: string, t: YahooTokens): Promise<YahooTokens> {
  if (t.expires_at - Date.now() > 5 * 60_000 && t.access_token) return t;
  const n = await brokerRefresh(base, t.refresh_token);
  return { ...n, refresh_token: n.refresh_token || t.refresh_token };
}
