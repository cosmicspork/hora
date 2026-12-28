// Every rule about who may change what, over D1.
//
// D1 has no interactive transactions, so a write reads what it needs, decides,
// and sends its statements as one batch, which lands whole or not at all. What
// keeps two racing writes apart is in the schema: every change to an entry
// adds the revision for its next version, and (entry_id, version) is unique,
// so the later of two writes made from one version fails. `raced` turns those
// failures into the refusal the loser would have got by arriving second.
import { conflict, forbidden, HoraError, invalid, notFound } from "./errors";
import type { EditEntry, Entry, EntryState, Grouping, ListEntries, LogEntry, Proposal, ProposalState, ProposeChange, Warning, Writer } from "./model";
import { addDays, dateOf, format, type Instant, isoWeek, offsetText, parseDate, spanMinutes, utcNow, Zone } from "./time";

const MAX_TEXT = 2000;
const MAX_REFS = 20;
const MAX_MINUTES = 24 * 60;
const LONG_MINUTES = 10 * 60;
const FUTURE_SLACK_MS = 5 * 60_000;
export const REF_KINDS = ["workboard", "jira", "pr", "commit", "kritee", "tracon", "issue"];

type Bind = string | number | null;
type Snapshot = Record<string, unknown>;

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  client: string | null;
  billable_default: number;
  archived: number;
  version: number;
  created_at: string;
  updated_at: string;
}

/** The editable content of an entry, resolved and checked. */
interface Content {
  project_id: string;
  project: string;
  date: string;
  start: Instant | null;
  end: Instant | null;
  minutes: number | null;
  description: string;
  billable: boolean;
  refs: string[];
}

interface Row {
  id: string;
  project_id: string;
  slug: string;
  project_name: string;
  date: string;
  started_at: string | null;
  ended_at: string | null;
  start_ms: number | null;
  end_ms: number | null;
  minutes: number | null;
  description: string;
  billable: number;
  state: EntryState;
  author: string;
  refs_json: string;
  import_key: string | null;
  deleted_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  session: string | null;
  node: string | null;
  client: string | null;
  pending: number;
  overlaps: string;
}

// The entries a row overlaps come with it, so a list is one query. ?1 is now.
const ROW_SELECT = `SELECT e.id,e.project_id,p.slug,p.name AS project_name,e.date,e.started_at,e.ended_at,e.start_ms,e.end_ms,e.minutes,e.description,e.billable,e.state,e.author,e.refs_json,e.import_key,e.deleted_at,e.version,e.created_at,e.updated_at,e.session,e.node,e.client,
(SELECT count(*) FROM proposal q WHERE q.entry_id=e.id AND q.state='pending') AS pending,
(SELECT json_group_array(id) FROM (SELECT o.id FROM entry o WHERE o.deleted_at IS NULL AND o.id<>e.id AND o.start_ms<COALESCE(e.end_ms,?1) AND COALESCE(o.end_ms,?1)>e.start_ms ORDER BY o.start_ms LIMIT 5)) AS overlaps
FROM entry e JOIN project p ON p.id=e.project_id`;

const NO_PROPOSAL = { id: null, author: null } as const;

function parsed(text: string | null): Instant | null {
  // Stored times always carry an offset, so the zone plays no part.
  return text === null ? null : UTC.parseInstant(text);
}

const UTC = new Zone("UTC");

function contentOf(row: Row): Content {
  return {
    project_id: row.project_id,
    project: row.slug,
    date: row.date,
    start: parsed(row.started_at),
    end: parsed(row.ended_at),
    minutes: row.minutes,
    description: row.description,
    billable: row.billable === 1,
    refs: JSON.parse(row.refs_json) as string[],
  };
}

/** The effective end for overlap checks; null while running. */
function endMs(c: Content): number | null {
  if (c.end) return c.end.ms;
  return c.start && c.minutes !== null ? c.start.ms + c.minutes * 60_000 : null;
}

const snapshot = (c: Content, state: EntryState): Snapshot => ({
  project: c.project,
  date: c.date,
  started_at: c.start && format(c.start),
  ended_at: c.end && format(c.end),
  minutes: c.minutes,
  description: c.description,
  billable: c.billable,
  refs: c.refs,
  state,
  deleted: false,
});

/** `{field: [before, after]}` for each field that differs. */
function diff(before: Snapshot, after: Snapshot): Record<string, [unknown, unknown]> {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const [field, value] of Object.entries(after)) {
    const old = before[field] ?? null;
    if (JSON.stringify(old) !== JSON.stringify(value)) changes[field] = [old, value];
  }
  return changes;
}

const optional = <K extends string>(key: K, value: string | null) => (value === null ? {} : ({ [key]: value } as Record<K, string>));

function entryFrom(row: Row): Entry {
  const warnings: Warning[] = [];
  const deleted = row.deleted_at !== null;
  if (!deleted) {
    if (row.start_ms !== null && row.minutes === null && Date.now() - row.start_ms > LONG_MINUTES * 60_000) {
      warnings.push({ code: "long_timer", message: "This timer has run more than 10 hours." });
    } else if (row.minutes !== null && row.minutes > LONG_MINUTES) {
      warnings.push({ code: "long_entry", message: "More than 10 hours in one entry." });
    }
    if (row.start_ms === null) {
      warnings.push({ code: "untimed", message: "No start time, so overlaps can't be checked." });
    } else {
      for (const entry of JSON.parse(row.overlaps) as string[]) {
        warnings.push({ code: "overlap", message: "Overlaps another entry.", entry });
      }
    }
  }
  return {
    id: row.id,
    project: row.slug,
    project_name: row.project_name,
    date: row.date,
    started_at: row.started_at,
    ended_at: row.ended_at,
    minutes: row.minutes,
    running: row.minutes === null,
    description: row.description,
    billable: row.billable === 1,
    state: row.state,
    author: row.author,
    ...optional("session", row.session),
    ...optional("node", row.node),
    ...optional("client", row.client),
    refs: JSON.parse(row.refs_json) as string[],
    import_key: row.import_key,
    deleted,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...(warnings.length ? { warnings } : {}),
    ...(row.pending ? { pending_proposals: row.pending } : {}),
  };
}

const projectFrom = (r: ProjectRow) => ({
  slug: r.slug,
  name: r.name,
  client: r.client,
  billable_default: r.billable_default === 1,
  archived: r.archived === 1,
  version: r.version,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

/** UUID v7: ids sort by when they were made. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ms = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function operatorOnly(by: Writer, message: string): void {
  if (!by.operator) throw forbidden(message);
}

function requiredText(field: string, raw: string, max: number): string {
  const value = raw.trim();
  if (!value) throw invalid(`\`${field}\` is required`);
  if ([...value].length > max) throw invalid(`\`${field}\` is longer than ${max} characters`);
  return value;
}

function optionalText(field: string, raw: string | null | undefined, max: number): string | null {
  return raw?.trim() ? requiredText(field, raw, max) : null;
}

export function validRef(value: string): boolean {
  if (!value || new TextEncoder().encode(value).length > 300 || /\s/u.test(value)) return false;
  if (/^https?:\/\//.test(value)) return URL.canParse(value) && new URL(value).host !== "";
  const colon = value.indexOf(":");
  return colon > 0 && REF_KINDS.includes(value.slice(0, colon)) && /^[A-Za-z0-9._/#@:-]+$/.test(value.slice(colon + 1));
}

function normalizeRefs(refs: string[]): string[] {
  if (refs.length > MAX_REFS) throw invalid(`at most ${MAX_REFS} refs`);
  const values = refs.map((raw) => raw.trim());
  for (const value of values) {
    if (!validRef(value)) {
      throw invalid(`\`${value}\` is not a ref; use kind:value with a kind of ${REF_KINDS.join(", ")}, or an http(s) URL`);
    }
  }
  return [...new Set(values)];
}

function validate(c: Content, zone: Zone): void {
  requiredText("description", c.description, MAX_TEXT);
  if (c.minutes !== null && (c.minutes < 1 || c.minutes > MAX_MINUTES)) throw invalid("`minutes` must be 1 to 1440");
  if (c.end && !c.start) throw invalid("`ended_at` needs `started_at`");
  const latest = zone.now().ms + FUTURE_SLACK_MS;
  if (c.start) {
    if (c.start.ms > latest) throw invalid("`started_at` is in the future");
    const day = dateOf(c.start);
    if (day !== c.date) throw invalid(`\`date\` ${c.date} doesn't match the start's local date ${day}`);
  }
  if (c.start && c.end) {
    if (c.end.ms <= c.start.ms) throw invalid("`ended_at` must be after `started_at`");
    if (c.end.ms > latest) throw invalid("`ended_at` is in the future");
    const seconds = (c.end.ms - c.start.ms) / 1000;
    if (seconds > MAX_MINUTES * 60) throw invalid("an entry spans at most 24 hours");
    if (c.minutes !== null && c.minutes * 60 > seconds + 59) throw invalid("`minutes` is more than the time between start and end");
  }
  if (c.date > addDays(zone.today(), 1)) throw invalid("`date` is in the future");
}

function period(date: string, by: Grouping): string {
  if (by === "week") return isoWeek(date);
  return by === "month" ? date.slice(0, 7) : date;
}

const EDIT_FIELDS = ["project", "date", "started_at", "ended_at", "minutes", "description", "billable", "refs"] as const;

export class Store {
  constructor(private readonly db: D1Database) {}

  private sql(query: string, ...binds: Bind[]): D1PreparedStatement {
    return this.db.prepare(query).bind(...binds);
  }

  /** Runs a write whole, naming what it lost to when it raced another. */
  private async write(statements: D1PreparedStatement[]): Promise<void> {
    try {
      await this.db.batch(statements);
    } catch (e) {
      const text = String(e);
      if (text.includes("revision.entry_id")) throw conflict();
      if (text.includes("proposal already decided")) throw invalid("This proposal is already decided.");
      if (text.includes("entry_one_running")) {
        const running = await this.runningRow();
        throw timerRunning(running?.id ?? "");
      }
      if (text.includes("entry.import_key")) throw new HoraError(409, "duplicate", "an entry with this import key exists");
      if (text.includes("proposal.entry_id")) throw new HoraError(409, "pending_proposal", "you already have a pending proposal for this entry; withdraw it first");
      throw e;
    }
  }

  // ---- Projects -------------------------------------------------------------

  async projects() {
    const { results } = await this.sql("SELECT * FROM project ORDER BY archived, name COLLATE NOCASE").all<ProjectRow>();
    return results.map(projectFrom);
  }

  private async project(slug: string): Promise<ProjectRow | null> {
    return this.sql("SELECT * FROM project WHERE slug=?1", slug.trim()).first<ProjectRow>();
  }

  /** A project that takes new time. */
  private async activeProject(slug: string): Promise<ProjectRow> {
    const found = await this.project(slug);
    if (!found) throw invalid(`no project \`${slug.trim()}\`; the operator adds projects`);
    if (found.archived) throw invalid(`project \`${found.slug}\` is archived`);
    return found;
  }

  private async projectId(slug: string | null | undefined): Promise<string | null> {
    if (slug === null || slug === undefined) return null;
    const found = await this.project(slug);
    if (!found) throw invalid(`no project \`${slug.trim()}\``);
    return found.id;
  }

  async createProject(by: Writer, input: { slug: string; name: string; client?: string | null; billable_default?: boolean | null }) {
    operatorOnly(by, "Only the operator adds projects.");
    const slug = input.slug.trim();
    if (slug.length > 64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      throw invalid("a slug is lowercase letters and digits in words joined by dashes");
    }
    const name = requiredText("name", input.name, 200);
    const client = optionalText("client", input.client, 200);
    const now = utcNow();
    const { meta } = await this.sql(
      "INSERT INTO project(id,slug,name,client,billable_default,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?6) ON CONFLICT(slug) DO NOTHING",
      newId(), slug, name, client, (input.billable_default ?? true) ? 1 : 0, now,
    ).run();
    if (meta.changes === 0) throw invalid(`project \`${slug}\` already exists`);
    return projectFrom((await this.project(slug))!);
  }

  async updateProject(
    by: Writer,
    input: { slug: string; version: number; name?: string | null; client?: string | null; billable_default?: boolean | null; archived?: boolean | null },
  ) {
    operatorOnly(by, "Only the operator changes projects.");
    const old = await this.project(input.slug);
    if (!old) throw notFound();
    const flag = (value: boolean | null | undefined, before: number) => (value === null || value === undefined ? before : value ? 1 : 0);
    const { meta } = await this.sql(
      "UPDATE project SET name=?1,client=?2,billable_default=?3,archived=?4,version=version+1,updated_at=?5 WHERE id=?6 AND version=?7",
      typeof input.name === "string" ? requiredText("name", input.name, 200) : old.name,
      typeof input.client === "string" ? optionalText("client", input.client, 200) : old.client,
      flag(input.billable_default, old.billable_default),
      flag(input.archived, old.archived),
      utcNow(), old.id, input.version,
    ).run();
    if (meta.changes === 0) throw conflict();
    return projectFrom((await this.project(old.slug))!);
  }

  // ---- Reads ----------------------------------------------------------------

  private async zoneSetting(): Promise<Zone | null> {
    const name = await this.sql("SELECT value FROM setting WHERE key='timezone'").first<string>("value");
    return name === null ? null : new Zone(name);
  }

  /** The zone for a write. A Worker has no host zone to fall back to. */
  private async zone(): Promise<Zone> {
    const zone = await this.zoneSetting();
    if (!zone) throw invalid("hora has no time zone yet; the operator sets it on hora's page, under Projects");
    return zone;
  }

  async state() {
    const [set, projects, running, waiting] = await Promise.all([
      this.zoneSetting(),
      this.projects(),
      this.running(),
      this.sql(
        "SELECT (SELECT count(*) FROM entry WHERE state='draft' AND deleted_at IS NULL) AS drafts,(SELECT count(*) FROM proposal WHERE state='pending') AS proposals",
      ).first<{ drafts: number; proposals: number }>(),
    ]);
    const zone = set ?? UTC;
    return {
      today: zone.today(),
      utc_offset: offsetText(zone.now().offset),
      projects,
      running,
      ...waiting!,
      timezone: set ? set.name : null,
      timezone_source: set ? "setting" : "unset",
      timezone_required: true,
    };
  }

  /** Entries keep the offsets they were recorded with; this changes only how hora reads and records time from now on. */
  async setTimezone(by: Writer, input: { timezone: string }) {
    operatorOnly(by, "Only the operator sets the time zone.");
    const zone = Zone.parse(input.timezone);
    await this.sql(
      "INSERT INTO setting(key,value,updated_by,updated_at) VALUES('timezone',?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at",
      zone.name, by.label, utcNow(),
    ).run();
    return this.state();
  }

  private async rows(where: string, ...binds: Bind[]): Promise<Row[]> {
    return (await this.sql(`${ROW_SELECT} ${where}`, Date.now(), ...binds).all<Row>()).results;
  }

  private async row(id: string): Promise<Row> {
    const [row] = await this.rows("WHERE e.id=?2", id);
    if (!row) throw notFound();
    return row;
  }

  /** A live (not deleted) entry at the expected version. */
  private async live(id: string, version: number): Promise<Row> {
    const row = await this.row(id);
    if (row.deleted_at !== null) throw notFound();
    if (row.version !== version) throw conflict();
    return row;
  }

  private async runningRow(): Promise<Row | null> {
    return (await this.rows("WHERE e.minutes IS NULL AND e.deleted_at IS NULL"))[0] ?? null;
  }

  async running(): Promise<Entry | null> {
    const row = await this.runningRow();
    return row && entryFrom(row);
  }

  async entry(id: string): Promise<Entry> {
    return entryFrom(await this.row(id));
  }

  async entries(filter: ListEntries): Promise<Entry[]> {
    const to = typeof filter.to === "string" ? parseDate(filter.to) : ((await this.zoneSetting()) ?? UTC).today();
    const from = typeof filter.from === "string" ? parseDate(filter.from) : addDays(to, -6);
    if (from > to) throw invalid("`from` is after `to`");
    const rows = await this.rows(
      "WHERE e.deleted_at IS NULL AND e.date BETWEEN ?2 AND ?3 AND (?4 IS NULL OR e.project_id=?4) AND (?5 IS NULL OR e.state=?5) ORDER BY e.date, e.start_ms IS NULL, e.start_ms, e.created_at, e.id",
      from, to, await this.projectId(filter.project), filter.state ?? null,
    );
    return rows.map(entryFrom);
  }

  async history(id: string) {
    await this.row(id);
    interface Raw {
      id: number; entry_id: string; version: number; actor: string; via: string; action: string; changes_json: string; reason: string | null; at: string;
      proposal_id: string | null; proposed_by: string | null; session: string | null; node: string | null; client: string | null; proposed_session: string | null;
    }
    const { results } = await this.sql(
      "SELECT r.*,p.session AS proposed_session FROM revision r LEFT JOIN proposal p ON p.id=r.proposal_id WHERE r.entry_id=?1 ORDER BY r.id", id,
    ).all<Raw>();
    return results.map((r) => ({
      id: r.id,
      entry_id: r.entry_id,
      version: r.version,
      actor: r.actor,
      via: r.via,
      action: r.action,
      changes: JSON.parse(r.changes_json) as unknown,
      reason: r.reason,
      at: r.at,
      ...optional("proposal_id", r.proposal_id),
      ...optional("proposed_by", r.proposed_by),
      ...optional("session", r.session),
      ...optional("node", r.node),
      ...optional("client", r.client),
      ...optional("proposed_session", r.proposed_session),
    }));
  }

  async summary(query: { from: string; to: string; project?: string | null; by?: Grouping }) {
    const from = parseDate(query.from);
    const to = parseDate(query.to);
    if (from > to) throw invalid("`from` is after `to`");
    const by = query.by ?? "day";
    const { results } = await this.sql(
      "SELECT e.date,p.slug,e.minutes,e.billable,e.state FROM entry e JOIN project p ON p.id=e.project_id WHERE e.deleted_at IS NULL AND e.minutes IS NOT NULL AND e.date BETWEEN ?1 AND ?2 AND (?3 IS NULL OR e.project_id=?3)",
      from, to, await this.projectId(query.project),
    ).all<{ date: string; slug: string; minutes: number; billable: number; state: EntryState }>();
    const zero = () => ({ billable_minutes: 0, nonbillable_minutes: 0, draft_minutes: 0, entries: 0 });
    const total = zero();
    const groups = new Map<string, { period: string; project: string } & ReturnType<typeof zero>>();
    for (const row of results) {
      const at = period(row.date, by);
      const key = `${at} ${row.slug}`;
      if (!groups.has(key)) groups.set(key, { period: at, project: row.slug, ...zero() });
      const field = row.state === "draft" ? "draft_minutes" : row.billable ? "billable_minutes" : "nonbillable_minutes";
      for (const t of [groups.get(key)!, total]) {
        t.entries += 1;
        t[field] += row.minutes;
      }
    }
    // Slugs and periods are ASCII, and a space sorts before both, so keys order as (period, project).
    return { from, to, by, rows: [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row), total };
  }

  // ---- Writes ---------------------------------------------------------------

  private insertEntry(by: Writer, id: string, c: Content, state: EntryState, importKey: string | null): D1PreparedStatement {
    return this.sql(
      "INSERT INTO entry(id,project_id,date,started_at,ended_at,start_ms,end_ms,minutes,description,billable,state,author,refs_json,import_key,created_at,updated_at,client) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?15,?16)",
      id, c.project_id, c.date, c.start && format(c.start), c.end && format(c.end), c.start?.ms ?? null, endMs(c), c.minutes, c.description,
      c.billable ? 1 : 0, state, by.label, JSON.stringify(c.refs), importKey, utcNow(), by.client,
    );
  }

  private revise(
    by: Writer, id: string, version: number, action: string, changes: Record<string, unknown>, reason: string | null = null,
    proposal: { id: string | null; author: string | null } = NO_PROPOSAL,
  ): D1PreparedStatement {
    return this.sql(
      "INSERT INTO revision(entry_id,version,actor,via,action,changes_json,reason,at,proposal_id,proposed_by,client) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
      id, version, by.label, by.operator ? "ui" : "agent", action, JSON.stringify(changes), reason, utcNow(), proposal.id, proposal.author, by.client,
    );
  }

  /** The entry's new content at its next version. */
  private update(row: Row, c: Content): D1PreparedStatement {
    return this.sql(
      "UPDATE entry SET project_id=?1,date=?2,started_at=?3,ended_at=?4,start_ms=?5,end_ms=?6,minutes=?7,description=?8,billable=?9,refs_json=?10,version=?11,updated_at=?12 WHERE id=?13",
      c.project_id, c.date, c.start && format(c.start), c.end && format(c.end), c.start?.ms ?? null, endMs(c), c.minutes, c.description,
      c.billable ? 1 : 0, JSON.stringify(c.refs), row.version + 1, utcNow(), row.id,
    );
  }

  private remove(by: Writer, row: Row, reason: string | null, proposal?: { id: string; author: string }): D1PreparedStatement[] {
    return [
      this.sql("UPDATE entry SET deleted_at=?1,version=?2,updated_at=?1 WHERE id=?3", utcNow(), row.version + 1, row.id),
      this.revise(by, row.id, row.version + 1, "delete", { deleted: [false, true] }, reason, proposal),
    ];
  }

  async log(by: Writer, input: LogEntry): Promise<Entry> {
    const [project, zone] = await Promise.all([this.activeProject(input.project), this.zone()]);
    const start = typeof input.started_at === "string" ? zone.parseInstant(input.started_at) : null;
    const end = typeof input.ended_at === "string" ? zone.parseInstant(input.ended_at) : null;
    const date = typeof input.date === "string" ? parseDate(input.date) : start ? dateOf(start) : zone.today();
    const minutes = input.minutes ?? (start && end ? Math.max(spanMinutes(start, end), 1) : null);
    if (minutes === null) throw invalid("give `minutes`, or both `started_at` and `ended_at`");
    const content: Content = {
      project_id: project.id,
      project: project.slug,
      date,
      start,
      end,
      minutes,
      description: input.description.trim(),
      billable: input.billable ?? project.billable_default === 1,
      refs: normalizeRefs(input.refs ?? []),
    };
    validate(content, zone);
    const key = optionalText("import_key", input.import_key, 200);
    if (key) {
      const id = await this.sql("SELECT id FROM entry WHERE import_key=?1", key).first<string>("id");
      if (id) throw new HoraError(409, "duplicate", `an entry with this import key exists: ${id}`, id);
    }
    const reason = optionalText("reason", input.reason, MAX_TEXT);
    const state = by.operator ? "confirmed" : "draft";
    const id = newId();
    await this.write([this.insertEntry(by, id, content, state, key), this.revise(by, id, 1, "create", diff({}, snapshot(content, state)), reason)]);
    return this.entry(id);
  }

  async edit(by: Writer, input: EditEntry): Promise<Entry> {
    const row = await this.live(input.id, input.version);
    if (!by.operator && row.state === "confirmed") {
      throw forbidden("Confirmed entries can be changed only by the operator. Propose the change with time_propose instead.");
    }
    const next = await this.applied(row, input);
    const reason = optionalText("reason", input.reason, MAX_TEXT);
    const changes = diff(snapshot(contentOf(row), row.state), snapshot(next, row.state));
    if (Object.keys(changes).length === 0) return entryFrom(row);
    await this.write([this.update(row, next), this.revise(by, row.id, row.version + 1, "update", changes, reason)]);
    return this.entry(row.id);
  }

  async delete(by: Writer, input: { id: string; version: number; reason?: string | null }): Promise<Entry> {
    const row = await this.live(input.id, input.version);
    if (!by.operator && row.state === "confirmed") throw forbidden("Confirmed entries can be deleted only by the operator.");
    await this.write(this.remove(by, row, optionalText("reason", input.reason, MAX_TEXT)));
    const { pending_proposals: _, ...entry } = await this.entry(row.id);
    return entry;
  }

  /** All or none. */
  async confirm(by: Writer, input: { entries: { id: string; version: number }[] }): Promise<Entry[]> {
    operatorOnly(by, "Only the operator confirms entries.");
    if (input.entries.length === 0) throw invalid("nothing to confirm");
    if (input.entries.length > 500) throw invalid("confirm at most 500 entries at once");
    const ids = JSON.stringify(input.entries.map((e) => e.id));
    const load = async () => new Map((await this.rows("WHERE e.id IN (SELECT value FROM json_each(?2))", ids)).map((r) => [r.id, r]));
    const rows = await load();
    const drafts = new Map<string, number>();
    for (const { id, version } of input.entries) {
      const row = rows.get(id);
      if (!row || row.deleted_at !== null) throw notFound();
      if (row.version !== version) throw conflict();
      if (row.minutes === null) throw invalid("Stop the timer before confirming it.");
      if (row.state === "draft") drafts.set(id, version + 1);
    }
    if (drafts.size) {
      const list = JSON.stringify([...drafts].map(([id, version]) => ({ id, version })));
      await this.write([
        this.sql("UPDATE entry SET state='confirmed',version=version+1,updated_at=?1 WHERE id IN (SELECT value->>'id' FROM json_each(?2))", utcNow(), list),
        this.sql(
          "INSERT INTO revision(entry_id,version,actor,via,action,changes_json,at,client) SELECT value->>'id',value->>'version',?1,'ui','confirm','{\"state\":[\"draft\",\"confirmed\"]}',?2,?3 FROM json_each(?4)",
          by.label, utcNow(), by.client, list,
        ),
      ]);
    }
    const after = await load();
    return input.entries.map((e) => entryFrom(after.get(e.id)!));
  }

  async start(
    by: Writer,
    input: { project: string; description: string; billable?: boolean | null; refs?: string[]; started_at?: string | null },
  ): Promise<Entry> {
    const running = await this.runningRow();
    if (running) throw timerRunning(running.id);
    const [project, zone] = await Promise.all([this.activeProject(input.project), this.zone()]);
    const start = typeof input.started_at === "string" ? zone.parseInstant(input.started_at) : zone.now();
    const content: Content = {
      project_id: project.id,
      project: project.slug,
      date: dateOf(start),
      start,
      end: null,
      minutes: null,
      description: input.description.trim(),
      billable: input.billable ?? project.billable_default === 1,
      refs: normalizeRefs(input.refs ?? []),
    };
    validate(content, zone);
    const state = by.operator ? "confirmed" : "draft";
    const id = newId();
    await this.write([this.insertEntry(by, id, content, state, null), this.revise(by, id, 1, "start", diff({}, snapshot(content, state)))]);
    return this.entry(id);
  }

  async stop(by: Writer, input: { description?: string | null; ended_at?: string | null }): Promise<Entry> {
    const row = await this.runningRow();
    if (!row) throw invalid("No timer is running.");
    if (!by.operator && row.state === "confirmed") throw forbidden("The running timer is the operator's; stop it in the UI.");
    const zone = await this.zone();
    const before = contentOf(row);
    const end = typeof input.ended_at === "string" ? zone.parseInstant(input.ended_at) : zone.now();
    if (end.ms <= before.start!.ms) throw invalid("The end must be after the start.");
    const minutes = Math.max(spanMinutes(before.start!, end), 1);
    if (minutes > MAX_MINUTES) throw invalid("The timer ran more than 24 hours; give `ended_at` for when you actually stopped.");
    const next = { ...before, end, minutes, description: input.description?.trim() ?? before.description };
    validate(next, zone);
    await this.write([
      this.update(row, next),
      this.revise(by, row.id, row.version + 1, "stop", diff(snapshot(before, row.state), snapshot(next, row.state))),
    ]);
    return this.entry(row.id);
  }

  /**
   * The entry's content after `input`, checked. Edits and proposals share it,
   * so a proposal is held to exactly the rules of an operator edit.
   */
  private async applied(row: Row, input: EditEntry): Promise<Content> {
    const next = contentOf(row);
    const running = next.minutes === null;
    if (typeof input.project === "string") {
      const project = await this.activeProject(input.project);
      next.project_id = project.id;
      next.project = project.slug;
    }
    const given = <T>(value: T | null | undefined): value is T => value !== null && value !== undefined;
    if (running && (given(input.ended_at) || given(input.minutes) || input.clear_times)) {
      throw invalid("Stop the timer before changing its end, minutes or times.");
    }
    const zone = await this.zone();
    if (input.clear_times) next.start = next.end = null;
    if (given(input.started_at)) next.start = zone.parseInstant(input.started_at);
    if (given(input.ended_at)) next.end = zone.parseInstant(input.ended_at);
    const timesChanged = input.clear_times || given(input.started_at) || given(input.ended_at);
    if (given(input.date)) next.date = parseDate(input.date);
    else if (timesChanged && next.start) next.date = dateOf(next.start);
    if (given(input.minutes)) next.minutes = input.minutes;
    else if (timesChanged && !running && next.start && next.end) next.minutes = Math.max(spanMinutes(next.start, next.end), 1);
    if (given(input.description)) next.description = input.description.trim();
    if (given(input.billable)) next.billable = input.billable;
    if (given(input.refs)) next.refs = normalizeRefs(input.refs);
    validate(next, zone);
    return next;
  }

  // ---- Proposals ------------------------------------------------------------

  /** Checked now against the rules of an operator edit; applied only when the operator accepts. */
  async propose(by: Writer, input: ProposeChange): Promise<Proposal> {
    if (by.operator) throw forbidden("The operator edits entries directly; proposals are for agents.");
    const reason = requiredText("reason", input.reason, MAX_TEXT);
    const row = await this.live(input.id, input.version);
    if (row.state === "draft") throw invalid("This entry is a draft; change it directly with time_edit or time_delete.");
    const pending = await this.sql("SELECT id FROM proposal WHERE entry_id=?1 AND author=?2 AND state='pending'", row.id, by.label).first<string>("id");
    if (pending) {
      throw new HoraError(409, "pending_proposal", `you already have a pending proposal for this entry: ${pending}; withdraw it first`, pending);
    }
    const edit: EditEntry = { id: input.id, version: input.version };
    for (const field of EDIT_FIELDS) if (input[field] !== null && input[field] !== undefined) Object.assign(edit, { [field]: input[field] });
    if (input.clear_times) edit.clear_times = true;
    let changes: Record<string, unknown>;
    if (input.delete) {
      if (Object.keys(edit).length > 2) throw invalid("Propose a deletion or a change, not both.");
      changes = { deleted: [false, true] };
    } else {
      changes = diff(snapshot(contentOf(row), row.state), snapshot(await this.applied(row, edit), row.state));
      if (Object.keys(changes).length === 0) throw invalid("Nothing would change.");
    }
    const id = newId();
    await this.write([
      this.sql(
        "INSERT INTO proposal(id,entry_id,entry_version,action,input_json,changes_json,reason,author,client,state,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,'pending',?10)",
        id, row.id, row.version, input.delete ? "delete" : "update", JSON.stringify(edit), JSON.stringify(changes), reason, by.label, by.client, utcNow(),
      ),
    ]);
    return this.proposal(id);
  }

  private async loadProposals(where: string, ...binds: Bind[]): Promise<Proposal[]> {
    interface Raw {
      id: string; entry_id: string; entry_version: number; action: "update" | "delete"; changes_json: string; reason: string; author: string; state: ProposalState;
      note: string | null; decided_by: string | null; created_at: string; decided_at: string | null; session: string | null; node: string | null; client: string | null;
      decided_session: string | null; decided_node: string | null;
    }
    const { results } = await this.sql(`SELECT * FROM proposal ${where}`, ...binds).all<Raw>();
    if (results.length === 0) return [];
    const ids = JSON.stringify([...new Set(results.map((p) => p.entry_id))]);
    const rows = new Map((await this.rows("WHERE e.id IN (SELECT value FROM json_each(?2))", ids)).map((r) => [r.id, r]));
    return results.map((p) => {
      const row = rows.get(p.entry_id)!;
      return {
        id: p.id,
        entry_id: p.entry_id,
        entry_version: p.entry_version,
        action: p.action,
        changes: JSON.parse(p.changes_json) as unknown,
        reason: p.reason,
        author: p.author,
        ...optional("session", p.session),
        ...optional("node", p.node),
        ...optional("client", p.client),
        state: p.state,
        note: p.note,
        decided_by: p.decided_by,
        ...optional("decided_session", p.decided_session),
        ...optional("decided_node", p.decided_node),
        created_at: p.created_at,
        decided_at: p.decided_at,
        stale: p.state === "pending" && (row.deleted_at !== null || row.version !== p.entry_version),
        entry: entryFrom(row),
      };
    });
  }

  private async proposal(id: string): Promise<Proposal> {
    const [found] = await this.loadProposals("WHERE id=?1", id);
    if (!found) throw notFound();
    return found;
  }

  proposals(filter: { state?: ProposalState | null; entry?: string | null }): Promise<Proposal[]> {
    return this.loadProposals(
      "WHERE (?1 IS NULL OR state=?1) AND (?2 IS NULL OR entry_id=?2) ORDER BY created_at DESC, id DESC LIMIT 500",
      filter.state ?? null, filter.entry ?? null,
    );
  }

  /** The statement that decides a proposal. One already decided fails the batch it is in. */
  private decide(by: Writer, id: string, state: ProposalState, note: string | null): D1PreparedStatement {
    return this.sql("UPDATE proposal SET state=?1,decided_by=?2,decided_at=?3,note=?4 WHERE id=?5", state, by.label, utcNow(), note, id);
  }

  async withdraw(by: Writer, input: { id: string }): Promise<Proposal> {
    const proposal = await this.proposal(input.id);
    if (proposal.author !== by.label) {
      throw forbidden("Only the agent that made a proposal can withdraw it; the operator rejects it.");
    }
    stillPending(proposal);
    await this.write([this.decide(by, proposal.id, "withdrawn", null)]);
    return this.proposal(proposal.id);
  }

  async reject(by: Writer, input: { id: string; note?: string | null }): Promise<Proposal> {
    operatorOnly(by, "Only the operator rejects proposals.");
    const note = optionalText("note", input.note, MAX_TEXT);
    const proposal = await this.proposal(input.id);
    stillPending(proposal);
    await this.write([this.decide(by, proposal.id, "rejected", note)]);
    return this.proposal(proposal.id);
  }

  /** Applies a pending proposal as an operator edit, keeping the entry's state. */
  async accept(by: Writer, input: { id: string; note?: string | null }): Promise<Proposal> {
    operatorOnly(by, "Only the operator accepts proposals.");
    const note = optionalText("note", input.note, MAX_TEXT);
    const proposal = await this.proposal(input.id);
    stillPending(proposal);
    if (proposal.stale) {
      throw new HoraError(409, "stale_proposal", "The entry changed after this proposal was made. Reject it, and ask for a new one if it still applies.");
    }
    const row = await this.live(proposal.entry_id, proposal.entry_version);
    const statements = [this.decide(by, proposal.id, "accepted", note)];
    if (proposal.action === "delete") {
      statements.push(...this.remove(by, row, proposal.reason, proposal));
    } else {
      const edit = JSON.parse((await this.sql("SELECT input_json FROM proposal WHERE id=?1", proposal.id).first<string>("input_json"))!) as EditEntry;
      const next = await this.applied(row, edit);
      const changes = diff(snapshot(contentOf(row), row.state), snapshot(next, row.state));
      if (Object.keys(changes).length) {
        statements.push(this.update(row, next), this.revise(by, row.id, row.version + 1, "update", changes, proposal.reason, proposal));
      }
    }
    await this.write(statements);
    return this.proposal(proposal.id);
  }
}

const timerRunning = (id: string) => new HoraError(409, "timer_running", `a timer is already running: ${id}`, id);

function stillPending(proposal: Proposal): void {
  if (proposal.state !== "pending") throw invalid(`This proposal is already ${proposal.state}.`);
}
