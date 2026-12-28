import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import worker from "../src/index";
import { HOST, ME, op, ready, rpc, send, token, tool, TRACON, yesterday } from "./helpers";

const withToken = (jwt: string) => worker.fetch(new Request(`${HOST}/api/state`, { headers: { "Cf-Access-Jwt-Assertion": jwt } }), env);

test("nothing answers without a token Access signed for this application", async () => {
  for (const path of ["/", "/api/state", "/mcp", "/assets/x.js"]) expect((await send(path, {}, null)).status, path).toBe(401);
  expect((await withToken(await token(ME))).status).toBe(200);
  expect((await withToken(await token(ME, { foreignKey: true }))).status).toBe(401);
  expect((await withToken(await token(ME, { header: { alg: "none" } }))).status).toBe(401);
  expect((await withToken(await token({ ...ME, aud: ["another-app"] }))).status).toBe(401);
  expect((await withToken(await token({ ...ME, iss: "https://evil.example" }))).status).toBe(401);
  expect((await withToken(await token({ ...ME, exp: 1 }))).status).toBe(401);
  const unset = { ...env, ACCESS_AUD: "" };
  const req = new Request(`${HOST}/api/state`, { headers: { "Cf-Access-Jwt-Assertion": await token({ ...ME, aud: [""] }) } });
  expect((await worker.fetch(req, unset)).status).toBe(401);
});

test("only the configured host answers", async () => {
  const req = new Request("https://hora.example.workers.dev/api/state", { headers: { "Cf-Access-Jwt-Assertion": await token(ME) } });
  expect((await worker.fetch(req, env)).status).toBe(404);
});

test("a service token has the tools and nothing else", async () => {
  expect((await rpc({ method: "ping" })).status).toBe(200);
  for (const path of ["/", "/api/state", "/api/export"]) expect((await send(path, {}, TRACON)).status, path).toBe(403);
  const res = await send("/api/ops/time_confirm", { method: "POST", body: "{}" }, TRACON);
  expect(res.status).toBe(403);
});

test("another site can't write with the operator's cookie", async () => {
  const body = JSON.stringify({ timezone: "UTC" });
  const post = (headers: Record<string, string>) => send("/api/ops/timezone_set", { method: "POST", body, headers });
  expect((await post({ Origin: "https://go.joshbowen.net" })).status).toBe(403);
  expect((await post({ "Sec-Fetch-Site": "same-site" })).status).toBe(403);
  expect((await post({ "Content-Type": "text/plain" })).status).toBe(400);
  expect((await send("/api/state", { method: "OPTIONS" })).status).toBe(405);
  expect((await post({ Origin: HOST, "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
});

test("the author is the client Access named, and the client's own name is kept beside it", async () => {
  await ready();
  const init = await rpc({ method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } } });
  const session = init.headers.get("Mcp-Session-Id")!;
  const log = { project: "acme", date: yesterday(), minutes: 30, description: "Work" };
  const named = await tool("time_log", log, TRACON, { "Mcp-Session-Id": session });
  expect(named.body).toMatchObject({ author: "agent:tracon", client: "claude-code", state: "draft" });
  expect((await tool("time_log", log, { common_name: "other.access" })).body.author).toBe("agent:other.access");
  // The person's own sign-in through an MCP client is still an agent.
  const mine = await tool("time_log", log, ME, { "Mcp-Session-Id": "nonsense" });
  expect(mine.body).toMatchObject({ author: "agent:operator@example.com", state: "draft" });
  expect(mine.body.client).toBeUndefined();
  const history = await op("time_history", { id: named.body.id });
  expect(history.body[0]).toMatchObject({ actor: "agent:tracon", via: "agent", client: "claude-code" });
});

test("the tools are the operations an agent may run", async () => {
  const { result } = (await (await rpc({ method: "tools/list" })).json()) as any;
  const names = result.tools.map((t: { name: string }) => t.name);
  expect(names).toHaveLength(16);
  for (const name of ["time_confirm", "proposal_accept", "proposal_reject", "project_create", "project_update", "timezone_set"]) {
    expect(names).not.toContain(name);
    const res = (await (await rpc({ method: "tools/call", params: { name, arguments: {} } })).json()) as any;
    expect(res.error.code, name).toBe(-32602);
  }
  expect((await rpc({ method: "resources/list" })).status).toBe(200);
  expect((await send("/mcp", {}, TRACON)).status).toBe(405);
});

test("arguments are held to the schema", async () => {
  await ready();
  for (const [args, says] of [
    [{ project: "acme", minutes: 5 }, "missing field `description`"],
    [{ project: "acme", minutes: 5, description: "x", colour: "red" }, "unknown field `colour`"],
    [{ project: "acme", minutes: "5", description: "x" }, "`minutes` must be integer or null"],
    [{ project: "acme", minutes: 1.5, description: "x" }, "`minutes` must be integer or null"],
    [{ project: "acme", minutes: 5, description: "x", refs: [1] }, "`refs`[0] must be string"],
  ] as const) {
    const { status, body } = await op("time_log", args);
    expect(status).toBe(400);
    expect(body.message).toContain(says);
  }
  expect((await op("time_list", { state: "maybe" })).body.message).toContain("must be one of draft, confirmed");
  expect((await op("nope")).status).toBe(404);
});
