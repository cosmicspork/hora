// hora on one host behind Cloudflare Access: the page and its API under /api/
// for the operator, and the tools at /mcp for agents. This is the one place
// that decides who is calling.
import { type Identity, verifyAccessJwt } from "./auth";
import type { Env } from "./env";
import { HoraError } from "./errors";
import { error, isJson, json, PAGE_CSP, readBody, withHeaders } from "./http";
import { importData, MAX_IMPORT_BYTES } from "./import";
import { handleMcp } from "./mcp";
import type { Writer } from "./model";
import { dispatch, ops } from "./ops";
import { Store } from "./store";

const MAX_BODY = 64 * 1024;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    let res: Response;
    try {
      res = await route(req, env, url);
    } catch (e) {
      if (e instanceof HoraError) {
        res = json(e.body(), e.status);
      } else {
        console.error(e);
        res = error(500, "internal_error", "Something went wrong in hora; nothing was changed.");
      }
    }
    return withHeaders(res, res.ok && url.pathname.startsWith("/assets/"));
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  if (url.hostname !== env.HOST) return error(404, "not_found", "Not found.");
  // No preflight is ever answered, so a page on another origin can't send JSON here.
  if (req.method === "OPTIONS") return error(405, "method_not_allowed", "Preflight requests are not answered.");
  const safe = req.method === "GET" || req.method === "HEAD";
  if (!safe) {
    // Access's cookie proves who the browser belongs to, not which page wrote the request.
    const site = req.headers.get("Sec-Fetch-Site");
    const origin = req.headers.get("Origin");
    if ((site !== null && site !== "same-origin" && site !== "none") || (origin !== null && origin !== url.origin)) {
      return error(403, "forbidden", "Requests from other sites are not allowed.");
    }
  }
  const who = await verifyAccessJwt(req.headers.get("Cf-Access-Jwt-Assertion"), env);
  if (!who) return error(401, "unauthorized", "Missing or invalid Access token.");

  const store = new Store(env.DB);
  if (url.pathname === "/mcp") {
    const agent = agentName(who, env);
    return agent ? handleMcp(req, store, agent) : error(403, "forbidden", "Access named no one for this token.");
  }
  // The page and its API are the person's; a service token has only the tools.
  if (who.service !== null || who.email === null) return error(403, "forbidden", "This is the operator's page. Agents use /mcp.");
  if (url.pathname.startsWith("/api/")) return api(req, env, store, url);
  if (!safe) return error(405, "method_not_allowed", "Method not allowed.");
  return page(req, env);
}

/** The author recorded for a caller of /mcp: a service token's configured name or client id, or the person who signed the client in. */
function agentName(who: Identity, env: Env): string | null {
  if (who.service === null) return who.email;
  return (Object.hasOwn(env.AGENTS ?? {}, who.service) && env.AGENTS[who.service]) || who.service;
}

const OPERATOR: Writer = { operator: true, label: "operator", client: null };

async function api(req: Request, env: Env, store: Store, url: URL): Promise<Response> {
  const path = url.pathname;
  if (req.method === "GET") {
    if (path === "/api/state") return json(await dispatch(store, OPERATOR, "time_overview", {}));
    if (path === "/api/ops") return json(ops);
    if (path === "/api/export") {
      const file = (await dispatch(store, OPERATOR, "time_export", Object.fromEntries(url.searchParams))) as Record<"content" | "content_type" | "filename", string>;
      return new Response(file.content, {
        headers: { "Content-Type": file.content_type, "Content-Disposition": `attachment; filename="${file.filename}"` },
      });
    }
  }
  if (req.method === "POST" && (path === "/api/import" || path.startsWith("/api/ops/"))) {
    if (!isJson(req)) return error(400, "invalid_request", "JSON Content-Type is required.");
    const importing = path === "/api/import";
    const body = await readBody(req, importing ? MAX_IMPORT_BYTES : MAX_BODY);
    if (body === null) return error(413, "invalid_request", "The request is too large.");
    let input: unknown;
    try {
      input = body === "" ? {} : JSON.parse(body);
    } catch {
      return error(400, "invalid_request", "Invalid JSON request.");
    }
    return json(importing ? await importData(env.DB, input) : await dispatch(store, OPERATOR, path.slice("/api/ops/".length), input));
  }
  return error(404, "not_found", "Not found.");
}

async function page(req: Request, env: Env): Promise<Response> {
  const res = await env.ASSETS.fetch(req);
  if (res.status === 404) return error(404, "not_found", "Not found.");
  const out = new Response(res.body, res);
  out.headers.set("Content-Security-Policy", PAGE_CSP);
  return out;
}
