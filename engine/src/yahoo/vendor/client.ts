import { XMLParser } from "fast-xml-parser";

const YAHOO_TOKEN_URL = "https://api.login.yahoo.com/oauth2/get_token";
const YAHOO_FANTASY_BASE = "https://fantasysports.yahooapis.com/fantasy/v2";

export type YahooTokens = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
};

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: true,
  trimValues: true,
});

export class YahooClient {
  private tokens: YahooTokens;
  private clientId: string;
  private clientSecret: string;
  private lastRequestAt = 0;
  private readonly minRequestSpacingMs = 1000;

  constructor(opts: {
    tokens: YahooTokens;
    clientId: string;
    clientSecret: string;
  }) {
    this.tokens = opts.tokens;
    this.clientId = opts.clientId;
    this.clientSecret = opts.clientSecret;
  }

  getTokens(): YahooTokens {
    return this.tokens;
  }

  private refreshing: Promise<void> | null = null;

  /** Refresh once even when several calls start together (Yahoo may rotate the refresh token). */
  private ensureFreshToken(): Promise<void> {
    if (Date.now() < this.tokens.expires_at - 60_000) return Promise.resolve();
    if (!this.refreshing) {
      this.refreshing = this.refresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async refresh(): Promise<void> {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: "oob",
      refresh_token: this.tokens.refresh_token,
      grant_type: "refresh_token",
    });
    const res = await fetch(YAHOO_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) {
      throw new Error(`Yahoo token refresh failed: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
    };
    this.tokens = {
      access_token: json.access_token,
      refresh_token: json.refresh_token ?? this.tokens.refresh_token,
      expires_at: Date.now() + json.expires_in * 1000,
    };
  }

  private gate: Promise<void> = Promise.resolve();

  /** At most one Yahoo call per second per client, even when calls run in parallel. */
  private throttle(): Promise<void> {
    const next = this.gate.then(async () => {
      const elapsed = Date.now() - this.lastRequestAt;
      if (elapsed < this.minRequestSpacingMs) {
        await new Promise((r) => setTimeout(r, this.minRequestSpacingMs - elapsed));
      }
      this.lastRequestAt = Date.now();
    });
    this.gate = next.catch(() => {});
    return next;
  }

  async get<T = unknown>(path: string, retries = 4): Promise<T> {
    await this.ensureFreshToken();
    const url = path.startsWith("http") ? path : `${YAHOO_FANTASY_BASE}${path}`;
    let lastErr: unknown;
    for (let attempt = 0; attempt < retries; attempt++) {
      await this.throttle();
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.tokens.access_token}`,
          Accept: "application/xml",
        },
        cache: "no-store",
      });
      if (res.ok) {
        return parseYahooXml(await res.text()) as T;
      }
      // 999 is Yahoo's "slow down"; 429 and 5xx are transient too. Back off and retry,
      // honouring Retry-After when Yahoo sends it (agreement 2c v).
      if (res.status === 999 || res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Yahoo transient error ${res.status}`);
        await new Promise((r) => setTimeout(r, backoffMs(attempt, res.headers.get("retry-after"))));
        continue;
      }
      throw new Error(`Yahoo error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}

/** Parse a Yahoo XML response the way every read does: fast-xml-parser, then drop emails. */
export function parseYahooXml(text: string): unknown {
  return stripPersonalFields(xml.parse(text));
}

/** Exponential backoff for Yahoo throttling: 2 s, 4 s, 8 s... capped at 20 s, or Retry-After. */
export function backoffMs(attempt: number, retryAfter?: string | null): number {
  const s = Number(retryAfter);
  if (Number.isFinite(s) && s > 0) return Math.min(s, 30) * 1000;
  return Math.min(2000 * 2 ** attempt, 20_000);
}

/**
 * Yahoo league, team and standings blocks carry managers' email addresses. We never
 * need them, so they are dropped the moment a response is parsed and never logged.
 */
export function stripPersonalFields<T>(node: T): T {
  if (Array.isArray(node)) {
    for (const item of node) stripPersonalFields(item);
  } else if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (key === "email" || key === "emails") delete obj[key];
      else stripPersonalFields(obj[key]);
    }
  }
  return node;
}

export function buildAuthorizeUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: "fspt-r",
    state: opts.state,
  });
  return `https://api.login.yahoo.com/oauth2/request_auth?${params}`;
}

export async function exchangeCode(opts: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
}): Promise<YahooTokens> {
  const body = new URLSearchParams({
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    redirect_uri: opts.redirectUri,
    code: opts.code,
    grant_type: "authorization_code",
  });
  const res = await fetch(YAHOO_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`Yahoo code exchange failed: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + json.expires_in * 1000,
  };
}
