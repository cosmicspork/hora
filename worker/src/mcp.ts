// hora's tools over MCP, at /mcp: each POST carries one JSON-RPC message and
// is answered with one JSON body.
//
// Whoever calls here is an agent, even when the person signed the client in:
// what they log is a draft, and only the page confirms it.
import { HoraError } from "./errors";
import { error, isJson, json, readBody } from "./http";
import type { Writer } from "./model";
import { dispatch, TOOLS } from "./ops";
import type { Store } from "./store";

/** The protocol revisions this speaks, newest first. They differ in nothing used here. */
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const MAX_BYTES = 256 * 1024;

const INSTRUCTIONS =
  "hora tracks client hours. What you log is a draft until the operator confirms it on hora's page. " +
  "You may edit and delete drafts; to change a confirmed entry, propose it with time_propose. Cite evidence in refs.";

interface Message {
  id?: unknown;
  method?: unknown;
  params?: { protocolVersion?: unknown; clientInfo?: { name?: unknown }; name?: unknown; arguments?: unknown };
}

// A client names itself once, in initialize. The server keeps no sessions, so
// the session id it hands out is that name, which the client then sends with
// every call. It is the client's word either way, and recorded as such.
const PRINTABLE = /[^\x20-\x7e]+/g;
const sessionFor = (name: unknown): string | null => {
  const text = typeof name === "string" ? name.replace(PRINTABLE, "").trim().slice(0, 64) : "";
  return text ? `c.${btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}` : null;
};
export function clientFrom(session: string | null): string | null {
  if (!session?.startsWith("c.") || session.length > 100) return null;
  try {
    return atob(session.slice(2).replace(/-/g, "+").replace(/_/g, "/")).replace(PRINTABLE, "").trim() || null;
  } catch {
    return null;
  }
}

export async function handleMcp(req: Request, store: Store, agent: string): Promise<Response> {
  if (req.method !== "POST") {
    const res = error(405, "method_not_allowed", "POST one JSON-RPC message; there is no event stream here");
    res.headers.set("Allow", "POST");
    return res;
  }
  if (!isJson(req)) return error(415, "unsupported_media_type", "send Content-Type: application/json");
  const version = req.headers.get("MCP-Protocol-Version");
  if (version !== null && !VERSIONS.includes(version)) return error(400, "bad_protocol_version", `this speaks MCP ${VERSIONS.join(", ")}`);

  const body = await readBody(req, MAX_BYTES);
  if (body === null) return rpcError(null, -32600, `a call can be at most ${MAX_BYTES} bytes`, 413);
  let message: Message;
  try {
    message = JSON.parse(body) as Message;
  } catch {
    return rpcError(null, -32700, "not JSON", 400);
  }
  if (typeof message !== "object" || message === null || Array.isArray(message) || typeof message.method !== "string") {
    return rpcError(null, -32600, "send one JSON-RPC request", 400);
  }
  // A notification has no id and gets no answer.
  if (message.id === undefined || message.id === null) return new Response(null, { status: 202 });

  const answer = (result: unknown, headers: Record<string, string> = {}) => json({ jsonrpc: "2.0", id: message.id, result }, 200, headers);
  switch (message.method) {
    case "initialize": {
      const asked = message.params?.protocolVersion;
      const session = sessionFor(message.params?.clientInfo?.name);
      return answer(
        {
          protocolVersion: typeof asked === "string" && VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "hora", version: "1" },
          instructions: INSTRUCTIONS,
        },
        session ? { "Mcp-Session-Id": session } : {},
      );
    }
    case "ping":
      return answer({});
    case "tools/list":
      return answer({ tools: TOOLS });
    case "tools/call": {
      const name = message.params?.name;
      if (typeof name !== "string" || !TOOLS.some((t) => t.name === name)) {
        return rpcError(message.id, -32602, `hora has no tool ${String(name)}`);
      }
      const by: Writer = { operator: false, label: `agent:${agent}`, client: clientFrom(req.headers.get("Mcp-Session-Id")) };
      const content = (value: unknown) => [{ type: "text", text: JSON.stringify(value) }];
      try {
        return answer({ content: content(await dispatch(store, by, name, message.params?.arguments)) });
      } catch (e) {
        if (e instanceof HoraError) return answer({ content: content(e.body()), isError: true });
        throw e;
      }
    }
    default:
      return rpcError(message.id, -32601, `hora has no ${message.method}`);
  }
}

const rpcError = (id: unknown, code: number, message: string, status = 200): Response =>
  json({ jsonrpc: "2.0", id, error: { code, message } }, status);
