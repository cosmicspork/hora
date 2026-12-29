-- hora's schema as the Rust binary has it (src/store.rs, schema 3), with what
-- D1 needs: it has no interactive transactions, so a write is one batch, and
-- the unique keys and the trigger below are what make two writes that raced
-- fail as a whole instead of both landing.
CREATE TABLE project(
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    client TEXT,
    billable_default INTEGER NOT NULL CHECK(billable_default IN (0,1)),
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE entry(
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES project(id),
    date TEXT NOT NULL,
    started_at TEXT,
    ended_at TEXT,
    start_ms INTEGER,
    end_ms INTEGER,
    minutes INTEGER CHECK(minutes IS NULL OR minutes BETWEEN 1 AND 1440),
    description TEXT NOT NULL,
    billable INTEGER NOT NULL CHECK(billable IN (0,1)),
    state TEXT NOT NULL CHECK(state IN ('draft','confirmed')),
    author TEXT NOT NULL,
    refs_json TEXT NOT NULL DEFAULT '[]',
    import_key TEXT UNIQUE,
    deleted_at TEXT,
    version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    -- The Tracon session and node, on entries from when hora was a plugin.
    session TEXT,
    node TEXT,
    -- What the MCP client called itself. Its word only; `author` is verified.
    client TEXT,
    CHECK(ended_at IS NULL OR started_at IS NOT NULL),
    CHECK(minutes IS NOT NULL OR (started_at IS NOT NULL AND ended_at IS NULL))
);
CREATE INDEX entry_date ON entry(date);
CREATE INDEX entry_start ON entry(start_ms);
-- At most one running timer: every running row indexes to the same value.
CREATE UNIQUE INDEX entry_one_running ON entry((minutes IS NULL)) WHERE minutes IS NULL AND deleted_at IS NULL;
CREATE TABLE proposal(
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES entry(id),
    entry_version INTEGER NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('update','delete')),
    input_json TEXT NOT NULL,
    changes_json TEXT NOT NULL,
    reason TEXT NOT NULL,
    author TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','accepted','rejected','withdrawn')),
    note TEXT,
    decided_by TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT,
    session TEXT,
    node TEXT,
    client TEXT,
    decided_session TEXT,
    decided_node TEXT
);
CREATE INDEX proposal_entry ON proposal(entry_id, state);
-- One pending proposal per entry per author.
CREATE UNIQUE INDEX proposal_one_pending ON proposal(entry_id, author) WHERE state='pending';
-- A proposal is decided once. Aborting takes the rest of the batch with it.
CREATE TRIGGER proposal_decided_once BEFORE UPDATE OF state ON proposal WHEN OLD.state<>'pending'
BEGIN SELECT RAISE(ABORT, 'proposal already decided'); END;
CREATE TABLE revision(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id TEXT NOT NULL REFERENCES entry(id),
    version INTEGER NOT NULL,
    actor TEXT NOT NULL,
    via TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('create','update','confirm','delete','start','stop')),
    changes_json TEXT NOT NULL,
    reason TEXT,
    at TEXT NOT NULL,
    proposal_id TEXT REFERENCES proposal(id),
    proposed_by TEXT,
    session TEXT,
    node TEXT,
    client TEXT
);
-- Every write to an entry adds the revision for its new version, so of two
-- writes made from the same version the second fails here.
CREATE UNIQUE INDEX revision_entry_version ON revision(entry_id, version);
CREATE TABLE setting(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
