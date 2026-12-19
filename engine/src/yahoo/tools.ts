/**
 * Yahoo-linked mode: the plugin's local connector tools. The read tools live in read-tools.ts (shared with the hosted
 * connector, ANA-144); this file adds what only a connector on the user's own computer can do: the sign-in kept in
 * ~/.fantasy-analyst, and status alerts (the user's own players' status codes, kept 30 days at most).
 */
import { fileURLToPath } from "node:url";
import { buildAuthorizeUrl, exchangeCode, YahooClient } from "./vendor/client";
import { assertTeamKey } from "./vendor/reader";
import { statusChanges, type StatusState } from "./map";
import { brokerBase, brokerExchange, brokerStartUrl, freshViaBroker } from "./broker";
import { pendingLoopback, startLoopback, withHandoff } from "./loopback";
import { appKeys, loadSignIn, readStatus, saveSignIn, signOut, statusPath, writePrivate } from "./session";
import { ATTRIBUTION, EMPTY_ROSTER, myTeams, obj, READ_TOOLS, retry401, roster, s, setBundledSnapshot, TEAM, type AnyObj, type Getter, type Tool } from "./read-tools";

export * from "./read-tools";

const REDIRECT = "oob";

export class NotSignedIn extends Error {}

// The plugin falls back on its bundled copy of the data when the download fails (issue #75).
setBundledSnapshot(fileURLToPath(new URL("../../team-check/data/snapshot.json", import.meta.url)));

/** ANA-152: how long yahoo_finish_sign_in waits for the hand-off. */
let WAIT_MS = 120_000;
export const setSignInWait = (ms: number) => { WAIT_MS = ms; };
const finishWithSite = (_site: string, tokens: Parameters<typeof saveSignIn>[0]) => saveSignIn(tokens, "site");


export const TOOLS: Tool[] = [
  {
    name: "yahoo_connection",
    description: "Whether the Yahoo connector is set up and signed in. No Yahoo call. Start here.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      const site = brokerBase();
      const sign = loadSignIn();
      const route = keys ? `your own Yahoo app (${keys.source})` : site ? "Yahoo sign-in through the League History site" : null;
      return {
        route: route ?? "none: no Yahoo app keys and the sign-in site is turned off",
        signed_in: Boolean(sign),
        next: !route ? "Fall back to reading Yahoo pages (reading-a-league.md)." : !sign ? "Call yahoo_sign_in." : "Call yahoo_my_teams.",
      };
    },
  },
  {
    name: "yahoo_sign_in",
    description: "Step 1 of a one-time Yahoo sign-in: returns a link. The user opens it, signs in to Yahoo and approves read-only Fantasy Sports access. With `connects_by_itself` true the sign-in then finishes on its own (the page hands it back to this computer): call yahoo_finish_sign_in with no code, which waits for it. Otherwise, or if the user pastes a code anyway, call yahoo_finish_sign_in with the code.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      if (keys) return {
        url: buildAuthorizeUrl({ clientId: keys.clientId, redirectUri: REDIRECT, state: "fantasy-analyst" }),
        tell_user: "Open this link, sign in to Yahoo, approve read-only Fantasy Sports access, and paste the code Yahoo shows here.",
      };
      const site = brokerBase();
      if (!site) throw new Error("No Yahoo sign-in route (no app keys, and the sign-in site is turned off): read Yahoo pages instead.");
      // ANA-152: on the user's own computer the site hands the code straight back to a one-time local listener.
      const lb = await startLoopback(async (code) => { finishWithSite(site, await freshViaBroker(site, await brokerExchange(site, code))); });
      if (lb) return {
        url: withHandoff(brokerStartUrl(site), lb), connects_by_itself: true,
        tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. It connects by itself: come back here when the page says Yahoo is connected. If it shows a code instead, paste the code here. The site only swaps the code for your sign-in and keeps nothing.",
      };
      return {
        url: brokerStartUrl(site), connects_by_itself: false,
        tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. The page then shows a code: paste it here. The site only swaps the code for your sign-in and keeps nothing.",
      };
    },
  },
  {
    name: "yahoo_finish_sign_in",
    description: "Step 2 of the Yahoo sign-in: exchanges the code the user pasted for a sign-in kept on this computer only (~/.fantasy-analyst, private to the user), then lists the user's NBA teams. With no code, waits (up to 2 minutes) for the sign-in to connect by itself after yahoo_sign_in returned connects_by_itself.",
    inputSchema: obj({ code: s("string", "The code Yahoo showed after approval. Leave out to wait for the sign-in to connect by itself.") }),
    yahoo: false,
    async run(args) {
      const raw = args.code === undefined || args.code === null ? "" : String(args.code).trim();
      if (!raw) {
        // ANA-152: the hand-off from the sign-in page.
        const lb = pendingLoopback();
        if (!lb) throw new Error("No sign-in is waiting: call yahoo_sign_in first, or pass the code the page showed.");
        let timer: ReturnType<typeof setTimeout> | undefined;
        const waited = await Promise.race([
          lb.done.then(() => "done" as const),
          new Promise<"timeout">((ok) => { timer = setTimeout(() => ok("timeout"), WAIT_MS); }),
        ]).finally(() => clearTimeout(timer));
        if (waited === "timeout") return { signed_in: false, waiting: true, tell_user: "Not connected yet. Finish the Yahoo page (sign in, Agree); if it shows a code, paste it here." };
        const saved = loadSignIn();
        if (!saved) throw new Error("The sign-in did not save. Start again.");
        const client = new YahooClient({ tokens: saved.tokens, clientId: "site", clientSecret: "" });
        return { signed_in: true, teams: await myTeams(client) };
      }
      const code = raw;
      if (!/^[A-Za-z0-9._~-]{4,200}$/.test(code)) throw new Error("That does not look like a Yahoo code: paste exactly what Yahoo showed.");
      const keys = appKeys();
      const site = keys ? null : brokerBase();
      if (!keys && !site) throw new Error("No Yahoo sign-in route.");
      const tokens = keys
        ? await exchangeCode({ clientId: keys.clientId, clientSecret: keys.clientSecret, redirectUri: REDIRECT, code })
        : await freshViaBroker(site!, await brokerExchange(site!, code));
      saveSignIn(tokens, keys ? "app" : "site");
      // ANA-156: a paste while the hand-off is still waiting: the wait ends as signed in, not expired.
      pendingLoopback()?.close(true);
      const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
      return { signed_in: true, teams: await myTeams(client) };
    },
  },
  {
    name: "yahoo_sign_out",
    description: "Deletes the Yahoo sign-in and the saved status-alert state from this computer.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      return { removed: signOut().length > 0 };
    },
  },
  ...READ_TOOLS,
  {
    name: "yahoo_status_changes",
    description: "Status alerts for the user's own players: what changed since the last check (a new status such as O or GTD, a player back to healthy, a new Yahoo news flag, players added or dropped). The first check only records. Keeps the user's own players' status codes on this computer for at most 30 days. 1 Yahoo call.",
    inputSchema: obj({ team_key: TEAM }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const r = await roster(y, teamKey);
      // One state per team, so checking several leagues keeps each one's last check (bug found Dec 13).
      const now = new Date().toISOString();
      const file = readStatus<{ teams?: Record<string, StatusState> }>();
      const teams: Record<string, StatusState> = {};
      for (const [k, v] of Object.entries(file?.teams ?? {})) if (Date.parse(now) - Date.parse(v.checked) < 30 * 86400000) teams[k] = v;
      const { changes, state, first_check } = statusChanges(teams[teamKey] ?? null, teamKey, r.players, now);
      teams[teamKey] = state;
      writePrivate(statusPath(), { teams });
      return { first_check, changes, checked: state.checked, ...(r.players.length ? {} : { notes: [EMPTY_ROSTER] }) };
    },
  },
];

/** Runs a tool: signs in from the saved sign-in when it reads Yahoo, and keeps a refreshed sign-in. */
export async function runTool(name: string, args: AnyObj, getter?: Getter): Promise<unknown> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  if (!tool.yahoo) return tool.run(args ?? {}, getter as Getter);
  if (getter) return { ...(await tool.run(args ?? {}, getter) as AnyObj), attribution: ATTRIBUTION };
  const keys = appKeys();
  const sign = loadSignIn();
  const site = brokerBase();
  if (!sign) throw new NotSignedIn(keys || site ? "Not signed in to Yahoo: call yahoo_sign_in." : "No Yahoo sign-in route: read Yahoo pages instead (reading-a-league.md).");
  let tokens = sign.tokens;
  const viaSite = sign.via === "site" || !keys;
  if (viaSite) {
    if (!site) throw new NotSignedIn("The Yahoo sign-in site is turned off: read Yahoo pages instead (reading-a-league.md).");
    tokens = await freshViaBroker(site, tokens);
  }
  const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
  try {
    return { ...(await tool.run(args ?? {}, retry401(client)) as AnyObj), attribution: ATTRIBUTION };
  } finally {
    const t = client.getTokens();
    if (t.access_token !== sign.tokens.access_token || t.refresh_token !== sign.tokens.refresh_token) saveSignIn(t, viaSite ? "site" : "app");
  }
}
