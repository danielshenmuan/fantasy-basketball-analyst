/**
 * Yahoo-linked mode: the plugin's Yahoo connector, an MCP server over stdio (newline-delimited JSON-RPC 2.0). Built to
 * skills/analyst/scripts/yahoo-connector.mjs and started by the plugin's .mcp.json. Small on purpose: initialize, ping,
 * tools/list and tools/call. Never writes anything but protocol messages to stdout, and never logs Yahoo responses.
 */
import { createInterface } from "node:readline";
import { AnalysisError } from "./matchup-run";
import { NotSignedIn, runTool, TOOLS } from "./tools";

// Not named as a Yahoo product: it is Fantasy Analyst's reader of the user's own Yahoo leagues.
const SERVER = { name: "fantasy-analyst-yahoo-league-reader", title: "Yahoo league reader for Fantasy Analyst", version: "0.1.0" };
const PROTOCOL = "2025-06-18";

type Msg = { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const send = (m: unknown): void => { process.stdout.write(JSON.stringify(m) + "\n"); };
const reply = (id: Msg["id"], result: unknown): void => send({ jsonrpc: "2.0", id, result });
const fail = (id: Msg["id"], code: number, message: string): void => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Error text for the model: Yahoo bodies are cut short and tokens never appear. */
function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/(access_token|refresh_token|client_secret)["'=:\s]+[^\s"',&]+/gi, "$1=…").slice(0, 400);
}

export async function handle(m: Msg): Promise<void> {
  if (m.id === undefined) return; // notifications (initialized, cancelled): nothing to answer
  switch (m.method) {
    case "initialize": {
      const asked = typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : PROTOCOL;
      return reply(m.id, { protocolVersion: asked, capabilities: { tools: {} }, serverInfo: SERVER,
        instructions: "Yahoo Fantasy basketball, read-only, live. Start with yahoo_connection. Show Yahoo data only in this chat; do not save it." });
    }
    case "ping":
      return reply(m.id, {});
    case "tools/list":
      return reply(m.id, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !["yahoo_finish_sign_in", "yahoo_sign_out"].includes(t.name) } })) });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      if (!TOOLS.some((t) => t.name === name)) return fail(m.id, -32602, `Unknown tool ${name}`);
      try {
        const out = await runTool(name, (m.params?.arguments as Record<string, unknown>) ?? {});
        return reply(m.id, { content: [{ type: "text", text: JSON.stringify(out) }] });
      } catch (e) {
        const text = e instanceof NotSignedIn || e instanceof AnalysisError ? e.message : `Yahoo read failed: ${errorText(e)}. Fall back to reading Yahoo pages (reading-a-league.md).`;
        return reply(m.id, { content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      return fail(m.id, -32601, `Method not found: ${m.method}`);
  }
}

/** Reads requests from stdin until it closes. */
export function serve(): void {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let m: Msg;
    try { m = JSON.parse(line) as Msg; } catch { return fail(null, -32700, "Parse error"); }
    handle(m).catch((e) => fail(m.id, -32603, errorText(e)));
  });
}
