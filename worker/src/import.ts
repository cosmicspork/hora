// Takes in what `hora export --json` writes: the tables of hora 0.10.0, the
// last release that ran as a local program, row for row, so ids, versions,
// revisions and recorded offsets are what they were.
import { HoraError, invalid } from "./errors";
import { Zone } from "./time";

/** Parents before children, with the columns that hora has. */
const TABLES = {
  project: ["id", "slug", "name", "client", "billable_default", "archived", "version", "created_at", "updated_at"],
  entry: [
    "id", "project_id", "date", "started_at", "ended_at", "start_ms", "end_ms", "minutes", "description", "billable", "state", "author", "refs_json",
    "import_key", "deleted_at", "version", "created_at", "updated_at", "session", "node",
  ],
  proposal: [
    "id", "entry_id", "entry_version", "action", "input_json", "changes_json", "reason", "author", "state", "note", "decided_by", "created_at", "decided_at",
    "session", "node", "decided_session", "decided_node",
  ],
  revision: [
    "id", "entry_id", "version", "actor", "via", "action", "changes_json", "reason", "at", "proposal_id", "proposed_by", "session", "node",
  ],
  setting: ["key", "value", "updated_by", "updated_at"],
} as const;
type Table = keyof typeof TABLES;
type Row = Record<string, unknown>;

/** D1 takes at most 2 MB in one bound value. */
const CHUNK_CHARS = 500_000;
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

function rowsOf(data: Row, table: Table): Row[] {
  const rows = (data.tables as Row | undefined)?.[table];
  if (!Array.isArray(rows)) throw invalid(`the file has no \`${table}\` table`);
  const known: readonly string[] = TABLES[table];
  for (const row of rows as Row[]) {
    const extra = Object.keys(row).find((key) => !known.includes(key));
    if (extra) throw invalid(`this hora doesn't know \`${table}.${extra}\`; nothing was imported`);
  }
  return rows as Row[];
}

function* chunks(rows: Row[]): Generator<string> {
  let texts: string[] = [];
  let size = 0;
  for (const text of rows.map((row) => JSON.stringify(row))) {
    if (texts.length && size + text.length > CHUNK_CHARS) {
      yield `[${texts.join(",")}]`;
      texts = [];
      size = 0;
    }
    texts.push(text);
    size += text.length + 1;
  }
  if (texts.length) yield `[${texts.join(",")}]`;
}

/** Into an empty hora only, and whole or not at all. */
export async function importData(db: D1Database, input: unknown): Promise<Record<string, number>> {
  const data = (typeof input === "object" && input !== null ? input : {}) as Row;
  if (data.format !== "hora-data" || data.schema !== 3) throw invalid("this is not a file `hora export --json` wrote, at schema 3");
  const held = await db.prepare("SELECT (SELECT count(*) FROM project)+(SELECT count(*) FROM entry) AS n").first<number>("n");
  if (held) throw new HoraError(409, "not_empty", "hora already holds projects or entries; an import only goes into an empty one");

  const statements: D1PreparedStatement[] = [];
  const counts: Record<string, number> = {};
  for (const table of Object.keys(TABLES) as Table[]) {
    const rows = rowsOf(data, table);
    if (table === "setting") {
      // Checked, since every later write reads it.
      const zone = rows.find((r) => r.key === "timezone")?.value;
      if (typeof zone !== "string") throw invalid("the file sets no time zone");
      Zone.parse(zone);
    }
    counts[table] = rows.length;
    const columns = TABLES[table];
    for (const chunk of chunks(rows)) {
      statements.push(
        db
          .prepare(
            `INSERT ${table === "setting" ? "OR REPLACE " : ""}INTO ${table}(${columns.join(",")}) SELECT ${columns.map((c) => `value->>'${c}'`).join(",")} FROM json_each(?1)`,
          )
          .bind(chunk),
      );
    }
  }
  await db.batch(statements);
  return counts;
}
