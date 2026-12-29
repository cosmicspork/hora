import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import fixture from "./fixtures/hora-data.json";
import { op, ready, send, TRACON } from "./helpers";

// The fixture is what `hora export --json` wrote, with the binary's own
// time_summary of the same data beside it.
const load = (data: unknown) => send("/api/import", { method: "POST", body: JSON.stringify(data) });
const { data, summary } = fixture;

test("an import keeps the totals per project and month, and every row as it was", async () => {
  const res = await load(data);
  expect(res.status, await res.clone().text()).toBe(200);
  expect((await op("time_summary", { from: "2026-01-01", to: "2026-12-31", by: "month" })).body).toEqual(summary);
  for (const [table, rows] of Object.entries(data.tables)) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
    expect(results.map(({ client: _, ...row }) => (table === "project" ? { ...row, client: _ } : row)), table).toEqual(rows);
  }
  expect((await op("time_overview")).body.timezone).toBe("America/New_York");
});

test("imported entries and proposals can be worked on", async () => {
  await load(data);
  const [pending] = (await op("time_proposals", { state: "pending" })).body;
  expect((await op("proposal_accept", { id: pending.id })).body).toMatchObject({ state: "accepted", entry: { deleted: true } });
  const [entry] = (await op("time_list", { from: "2026-01-01", to: "2026-12-31" })).body;
  expect((await op("time_edit", { id: entry.id, version: entry.version, minutes: 1 })).body.version).toBe(entry.version + 1);
});

test("an import goes only into an empty hora, whole or not at all", async () => {
  const broken = structuredClone(data) as any;
  broken.tables.revision.push({ ...broken.tables.revision[0], id: 9999 });
  expect((await load(broken)).status).toBe(500);
  expect((await op("time_projects")).body).toEqual([]);
  expect((await load({ ...data, schema: 4 })).status).toBe(400);
  const unknown = structuredClone(data) as any;
  unknown.tables.entry[0].rate = 5;
  expect(((await (await load(unknown)).json()) as any).message).toContain("entry.rate");
  expect((await send("/api/import", { method: "POST", body: "{}" }, TRACON)).status).toBe(403);
  await ready();
  expect((await load(data)).status).toBe(409);
});
