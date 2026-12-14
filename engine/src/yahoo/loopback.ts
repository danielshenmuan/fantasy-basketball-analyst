/**
 * ANA-152: Yahoo sign-in that connects by itself on the user's own computer. `yahoo_sign_in` starts a one-time listener on
 * 127.0.0.1 (a free port) with a random check value `n`, and adds both to the sign-in site link; after Yahoo approval the
 * site's page sends the browser to http://127.0.0.1:<port>/yahoo/callback?code=…&n=… (the loopback pattern, RFC 8252).
 * The listener accepts only the matching `n`, answers once, and closes after a success or after `ttlMs` (ANA-154: 30 minutes, so a slow sign-in still connects).
 * Pasting the code stays the fallback (Claude running elsewhere, a browser that does not follow the hand-off).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";

export interface Loopback {
  port: number;
  n: string;
  /** Resolves when the code has been swapped and saved (or rejects with why it was not). */
  done: Promise<void>;
  /** Stops listening. `signedIn` (ANA-156): the user signed in another way (a pasted code), so the wait ends as signed in. */
  close(signedIn?: boolean): void;
}

let current: Loopback | null = null;

/** The listener waiting for this session's sign-in, if any. */
export const pendingLoopback = (): Loopback | null => current;

const page = (title: string, body: string) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1.5rem;color:#1d1d1f}h1{font-size:1.6rem}</style></head>
<body><h1>${title}</h1><p>${body}</p></body></html>`;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Starts the listener. `onCode` swaps and saves the code (it throws on failure). Any earlier listener is closed first.
 * Off with FANTASY_ANALYST_YAHOO_LOOPBACK=off (then null: the user pastes the code).
 */
export async function startLoopback(onCode: (code: string) => Promise<void>, ttlMs = 30 * 60_000): Promise<Loopback | null> {
  if ((process.env.FANTASY_ANALYST_YAHOO_LOOPBACK ?? "").toLowerCase() === "off") return null;
  current?.close();
  const n = randomBytes(18).toString("base64url").replace(/[-_]/g, "x");
  let settle!: { ok: () => void; fail: (e: Error) => void };
  const done = new Promise<void>((ok, fail) => { settle = { ok, fail }; });
  done.catch(() => {});
  let finished = false;
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, title: string, body: string) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      res.end(page(title, body));
    };
    if (url.pathname !== "/yahoo/callback" || finished) return send(404, "Nothing here", "This sign-in link is no longer waiting. Start again from your AI chat.");
    const code = url.searchParams.get("code") ?? "", got = url.searchParams.get("n") ?? "";
    if (!same(got, n) || !/^[A-Za-z0-9._~-]{4,200}$/.test(code)) return send(400, "Sign-in not accepted", "This hand-off doesn't match the sign-in your AI chat started. Start again from your AI chat, or paste the code into it.");
    finished = true;
    try {
      await onCode(code);
      send(200, "Yahoo is connected", "You can close this tab and go back to your AI chat.");
      settle.ok();
    } catch (e) {
      send(502, "Yahoo sign-in didn't finish", "Start again from your AI chat.");
      settle.fail(e instanceof Error ? e : new Error(String(e)));
    }
    close();
  });
  const close = (signedIn = false) => {
    clearTimeout(timer);
    server.close();
    if (current === self) current = null;
    if (!finished) { finished = true; if (signedIn) settle.ok(); else settle.fail(new Error("The sign-in link expired. Start again.")); }
  };
  const timer = setTimeout(() => close(), ttlMs);
  timer.unref?.();
  try {
    await new Promise<void>((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", () => ok()); });
  } catch {
    clearTimeout(timer);
    return null;
  }
  server.unref();
  const addr = server.address();
  const self: Loopback = { port: typeof addr === "object" && addr ? addr.port : 0, n, done, close };
  current = self;
  return self;
}

/** The sign-in site link with the hand-off added. */
export const withHandoff = (startUrl: string, l: Loopback): string => `${startUrl}?port=${l.port}&n=${l.n}`;
