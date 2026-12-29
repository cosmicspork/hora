import { env } from "cloudflare:workers";
import { beforeEach, expect, test, vi } from "vitest";
import { Store } from "../src/store";
import { op, ready, tool, yesterday } from "./helpers";

beforeEach(() => ready());

const entry = (more: object = {}) => ({ project: "acme", date: yesterday(), minutes: 60, description: "Work", ...more });
const confirmed = async () => (await op("time_log", entry())).body;
const draft = async () => (await tool("time_log", entry())).body;

test("an agent's entry is a draft the operator confirms, and then the agent can only propose", async () => {
  const d = await draft();
  expect(d.state).toBe("draft");
  const edited = (await tool("time_edit", { id: d.id, version: 1, minutes: 45 })).body;
  expect(edited).toMatchObject({ version: 2, minutes: 45 });
  const [c] = (await op("time_confirm", { entries: [{ id: d.id, version: 2 }] })).body;
  expect(c).toMatchObject({ state: "confirmed", version: 3 });

  expect((await tool("time_edit", { id: d.id, version: 3, minutes: 5 })).body.error).toBe("forbidden");
  expect((await tool("time_delete", { id: d.id, version: 3 })).body.error).toBe("forbidden");
  const p = (await tool("time_propose", { id: d.id, version: 3, minutes: 50, reason: "Session log" })).body;
  expect(p).toMatchObject({ state: "pending", changes: { minutes: [45, 50] }, stale: false });
  expect((await tool("time_propose", { id: d.id, version: 3, minutes: 51, reason: "Again" })).body).toMatchObject({ error: "pending_proposal", id: p.id });
  expect((await op("proposal_accept", { id: p.id, note: "ok" })).body).toMatchObject({ state: "accepted", entry: { minutes: 50, version: 4 } });
  expect((await op("proposal_reject", { id: p.id })).status).toBe(400);
  const history = (await op("time_history", { id: d.id })).body;
  expect(history.map((r: { action: string }) => r.action)).toEqual(["create", "update", "confirm", "update"]);
  expect(history[3]).toMatchObject({ actor: "operator", proposed_by: "agent:tracon", proposal_id: p.id, reason: "Session log" });
});

test("a proposal goes stale when the entry changes, and a deletion can be proposed", async () => {
  const c = await confirmed();
  const p = (await tool("time_propose", { id: c.id, version: 1, delete: true, reason: "Duplicate" })).body;
  expect((await tool("time_propose", { id: c.id, version: 1, delete: true, minutes: 5, reason: "x" })).error).toBe(true);
  await op("time_edit", { id: c.id, version: 1, minutes: 30 });
  expect((await op("proposal_accept", { id: p.id })).body.error).toBe("stale_proposal");
  expect((await tool("time_withdraw", { id: p.id }, { common_name: "other.access" })).body.error).toBe("forbidden");
  expect((await tool("time_withdraw", { id: p.id })).body.state).toBe("withdrawn");
  const again = (await tool("time_propose", { id: c.id, version: 2, delete: true, reason: "Duplicate" })).body;
  expect((await op("proposal_accept", { id: again.id })).body.entry).toMatchObject({ deleted: true, version: 3 });
  expect((await op("time_list")).body).toEqual([]);
});

test("of two writes made from one version, one lands and the other is refused whole", async () => {
  const c = await confirmed();
  const by = { operator: true, label: "operator", client: null };
  // Both read version 1 before either writes.
  const store = new Store(env.DB);
  const edits = await Promise.allSettled([1, 2, 3].map((n) => store.edit(by, { id: c.id, version: 1, minutes: n })));
  const landed = edits.filter((e) => e.status === "fulfilled");
  expect(landed.length).toBe(1);
  for (const e of edits) if (e.status === "rejected") expect(e.reason).toMatchObject({ code: "version_conflict" });
  const now = (await op("time_show", { id: c.id })).body;
  expect(now.version).toBe(2);
  expect((await op("time_history", { id: c.id })).body).toHaveLength(2);
});

test("a raced decision leaves the proposal and the entry agreeing", async () => {
  const c = await confirmed();
  const p = (await tool("time_propose", { id: c.id, version: 1, minutes: 5, reason: "Shorter" })).body;
  await Promise.all([op("proposal_accept", { id: p.id }), op("proposal_reject", { id: p.id }), op("proposal_accept", { id: p.id })]);
  const after = (await op("time_proposals")).body[0];
  expect(after.entry.minutes).toBe(after.state === "accepted" ? 5 : 60);
  expect((await op("time_history", { id: c.id })).body).toHaveLength(after.state === "accepted" ? 2 : 1);
});

test("one timer runs at a time, and an agent can't stop the operator's", async () => {
  const mine = (await op("time_start", { project: "acme", description: "Mine" })).body;
  expect(mine).toMatchObject({ running: true, state: "confirmed", minutes: null });
  expect((await tool("time_start", { project: "acme", description: "Theirs" })).body).toMatchObject({ error: "timer_running", id: mine.id });
  expect((await tool("time_stop")).body.error).toBe("forbidden");
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60_000);
  expect((await op("time_stop")).body).toMatchObject({ running: false, version: 2 });
  const by = { operator: false, label: "agent:x", client: null };
  const store = new Store(env.DB);
  const starts = await Promise.allSettled([1, 2].map(() => store.start(by, { project: "acme", description: "Raced" })));
  expect(starts.filter((s) => s.status === "fulfilled")).toHaveLength(1);
  expect(starts.find((s) => s.status === "rejected")).toMatchObject({ reason: { code: "timer_running" } });
});

test("confirming is all or none", async () => {
  const [a, b] = [await draft(), await draft()];
  expect((await op("time_confirm", { entries: [{ id: a.id, version: 1 }, { id: b.id, version: 9 }] })).status).toBe(409);
  expect((await op("time_overview")).body.drafts).toBe(2);
  const both = [a, b].map(({ id, version }) => ({ id, version }));
  expect((await op("time_confirm", { entries: both })).body.map((e: { state: string }) => e.state)).toEqual(["confirmed", "confirmed"]);
});

test("an import key logs once", async () => {
  const first = (await op("time_log", entry({ import_key: "k1" }))).body;
  expect((await op("time_log", entry({ import_key: "k1" }))).body).toMatchObject({ error: "duplicate", id: first.id });
});

test("times are read in the zone, keep a given offset, and decide the date", async () => {
  const day = yesterday();
  const local = (await op("time_log", { project: "acme", started_at: `${day} 09:00`, ended_at: `${day} 10:30`, description: "Local" })).body;
  expect(local).toMatchObject({ started_at: `${day}T09:00:00+05:30`, minutes: 90, date: day });
  const given = (await op("time_log", { project: "acme", started_at: `${day}T09:15:00-05:00`, minutes: 30, description: "Away" })).body;
  expect(given.started_at).toBe(`${day}T09:15:00-05:00`);
  const inside = (await op("time_log", { project: "acme", started_at: `${day} 10:00`, minutes: 10, description: "Inside" })).body;
  expect(inside.warnings).toEqual([{ code: "overlap", message: "Overlaps another entry.", entry: local.id }]);
  expect((await op("time_edit", { id: local.id, version: 1, clear_times: true })).body).toMatchObject({ started_at: null, minutes: 90 });
});

test("a zone is required before time is recorded, and an offset is not a zone", async () => {
  await env.DB.prepare("DELETE FROM setting").run();
  expect((await op("time_overview")).body).toMatchObject({ timezone: null, timezone_source: "unset" });
  expect((await op("time_log", entry())).body.message).toContain("no time zone yet");
  for (const timezone of ["+05:30", "Mars/Olympus", ""]) expect((await op("timezone_set", { timezone })).status, timezone).toBe(400);
});

test("clock changes: a time that happens twice is the earlier, one that never does is refused", async () => {
  await op("timezone_set", { timezone: "America/New_York" });
  const at = (started_at: string) => op("time_log", { project: "acme", started_at, minutes: 5, description: "x" });
  expect((await at("2026-11-01 01:30")).body.started_at).toBe("2026-11-01T01:30:00-04:00");
  expect((await at("2026-03-08 02:30")).body.message).toContain("does not exist in local time");
  expect((await at("2026-03-08 03:30")).body.started_at).toBe("2026-03-08T03:30:00-04:00");
  expect((await at("2026-02-30 09:00")).status).toBe(400);
});

test("a project's change is refused on a stale version, and an archived one takes no time", async () => {
  expect((await op("project_update", { slug: "acme", version: 1, archived: true })).body).toMatchObject({ archived: true, version: 2 });
  expect((await op("project_update", { slug: "acme", version: 1, name: "X" })).status).toBe(409);
  expect((await op("time_log", entry())).body.message).toBe("project `acme` is archived");
  expect((await op("project_create", { slug: "acme", name: "Again" })).body.message).toBe("project `acme` already exists");
});
