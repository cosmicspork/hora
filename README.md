# hora

Local time tracking for client hours. Agents propose entries; you confirm them. Every change records who made it.

hora is one binary: a SQLite store, a web UI for you, and a CLI and HTTP API for agents. It listens on loopback only and keeps no credentials. It runs on its own, or as a [Tracon](https://github.com/cosmicspork/tracon) plugin (see [As a Tracon plugin](#as-a-tracon-plugin)).

## Install and run

Requires Rust and Bun to build.

```sh
bun install --cwd spa
bun run --cwd spa build
cargo install --path . --locked
hora serve
```

Open `http://localhost:4530/`. Build the frontend before compiling Rust: release builds embed `spa/dist`, and a missing `spa/dist` fails compilation.

`hora serve --port` changes the port (default 4530). `--data-dir` or `HORA_DATA_DIR` moves the database from `~/.local/share/hora/hora.sqlite3`. The directory and database are private (0700/0600). `hora export --data <dir> --out <empty dir>` writes a consistent copy of the database in `<dir>`, safe while the server runs (see [Replicated data](#replicated-data)); otherwise back up the database and its WAL sidecars together while the server is stopped. A database from a newer hora is refused rather than downgraded. `hora serve --read-only` serves a copy as it was when the server started and refuses every change.

To start hora on demand, install the units in `contrib/systemd/` into `~/.config/systemd/user/` and run `systemctl --user enable --now hora.socket`. hora takes the listening socket from systemd and binds its own port only when started by hand.

## Using it

- **Week** shows each day's entries with totals: confirmed billable, confirmed other, and drafts. Add time to a day, or click an entry to edit it and see its history.
- **The timer bar** starts and stops a timer. One runs at a time. A timer running over 10 hours is flagged; open it to correct the start, or stop it and fix the end.
- **Drafts** lists what agents proposed, oldest first. Check each against its refs, edit what's off, and confirm them singly or in bulk. Above the drafts are agents' proposed changes to confirmed entries: each shows the fields before and after, with the agent's reason. Accept applies it as your edit; Reject leaves the entry alone. Either can carry a note for the agent. An entry with a pending proposal is marked in Week.
- **Summary** totals hours by day, week or month and project, and exports CSV or JSONL.
- **Projects** holds the slugs agents log against. A slug never changes, so other tools can key on it.

Times keep the offset they were recorded in, so an entry worked in New York still reads 20:30 after you fly to Berlin. A recorded offset that differs from the browser's is shown next to the time.

**Time zone.** hora decides local time in one IANA zone: what "today" is, how a time typed without an offset (`2026-11-07 17:40`) is read, the offset a timer's start and stop and a log record, the default date ranges of lists, and the date of a log that gives none. Set it under **Projects › Time zone** (operator only; agents can't). It is kept in hora's database, so it travels with an export, a read copy or a move to another node. Unset, hora uses its host's zone. `time_overview` and `/api/state` give the effective zone as `timezone`, `utc_offset` and `today`, and `timezone_source` says whether it is your `setting` or the `host` fallback. Changing it changes nothing already recorded: each entry keeps its own offset and date.

Overlapping entries, entries over 10 hours, and entries with no start time get warnings. Nothing is refused for them.

## For agents

Set `HORA_AGENT` to your name; it is recorded as the author of every change. `HORA_URL` points at the server (default `http://127.0.0.1:4530`). Every command prints JSON.

```sh
export HORA_AGENT=claude-code
hora projects
hora log -p acme --start "2026-11-07 17:40" --end "2026-11-07 19:05" \
  -m "Vite 8 upgrade and CI fixes" --ref pr:acme-web#116 --ref commit:acme-web@4f2a9c1
hora log -p acme --date 2026-11-06 --minutes 45 -m "Client call" --reason "From calendar"
hora list --from 2026-11-01 --state draft
hora edit <id> --version 1 --minutes 50 --reason "Commits end at 18:30"
hora start -p acme -m "Content freshness fix"
hora stop
hora summary --from 2026-11-01 --to 2026-11-30 --by week
hora propose <id> --version 2 -m "Login fixes" --ref pr:acme-web#157 \
  --reason "Matches the session log"
hora proposals --state pending
hora withdraw <proposal-id>
hora overview      # today's date and offset, projects, timer, what waits on you
hora export --from 2026-11-01 --to 2026-11-30 > november.csv
```

What agents can and can't do:

- An agent's entry is a **draft** until you confirm it. Agents may edit and delete drafts, never confirmed entries.
- To change or delete a confirmed entry, an agent **proposes** it (`hora propose`, with `--delete` for a deletion). A proposal needs a reason and is checked against the same rules as your own edit, but changes nothing until you accept it. An agent has at most one pending proposal per entry, and may withdraw it. If the entry changes before you decide, the proposal goes stale and can only be rejected. Proposals on drafts are refused: edit the draft instead.
- Only you confirm entries, accept or reject proposals, and manage projects.
- An agent may stop only a timer an agent started.
- Times are RFC 3339 with an offset, kept as given, or `YYYY-MM-DD HH:MM` in hora's time zone (`hora overview` shows it). Give `minutes`, or a start and an end; minutes may be less than the span (breaks), never more.
- Cite evidence in refs: `workboard:<id>`, `jira:<KEY>`, `pr:<repo>#<n>`, `commit:<repo>@<sha>`, `kritee:<id>`, `tracon:<id>`, `issue:<...>`, or an http(s) URL.
- An `--import-key` makes logging idempotent: a second entry with the same key is refused as a duplicate, so a backfill can be re-run.

`hora ops` lists every operation with its JSON input schema, and `hora call <op> '<json>'` (or `-` for stdin) runs any of them. Over HTTP, `POST /api/agent/ops/<op>` with an `X-Hora-Agent` header and a JSON body does the same; `GET /api/agent/ops` lists them. The agent API refuses any request carrying an `Origin` header, so a web page can't call it.

### Operations, routes and tools

Every action is one operation in `src/ops.rs`. The HTTP API, the CLI, the web UI and the Tracon tools are all built from that list, so they offer the same things:

| Operation | Tool | HTTP |
|---|---|---|
| `time_overview` | yes | `POST /api/ops/time_overview`, and `GET /api/state` for the page |
| `time_projects`, `time_list`, `time_show`, `time_history`, `time_status`, `time_summary`, `time_proposals` | yes (read) | `POST /api/ops/<op>` |
| `time_export` | yes (read) | `POST /api/ops/time_export`, and `GET /api/export?format=&from=&to=&project=` as a download |
| `time_log`, `time_edit`, `time_delete`, `time_start`, `time_stop`, `time_propose`, `time_withdraw` | yes (write) | `POST /api/ops/<op>` |
| `time_confirm`, `proposal_accept`, `proposal_reject`, `project_create`, `project_update`, `timezone_set` | no: operator only | `POST /api/ops/<op>`; refused on the agent API |

Each `POST /api/ops/<op>` is also `POST /api/agent/ops/<op>` on the agent API. `GET /api/ops` and `GET /api/agent/ops` list the operations, as `tools/list` lists the tools. `tests/parity.rs` fails if a route is added outside the route table in `src/http.rs`, if a route's operation is not a tool, if an operation is not a tool without a stated reason, or if the page or the CLI calls something that doesn't exist.

## What the gate is, and isn't

hora keeps a cooperative agent accountable: its work arrives as drafts or proposals, and every change is recorded with its author. A change made by accepting a proposal is recorded as yours, with the proposing agent beside it. It does not stop a hostile one. An agent running as you can open the database, or send a request that claims to come from the web UI. The author recorded for agent changes is the name the agent gives. As a Tracon plugin, the node attests the caller of each tool call instead.

## As a Tracon plugin

hora also runs as a Tracon plugin with a UI:

```sh
tracon plugin add cosmicspork/hora
```

The node starts `hora serve --socket <path> --data <dir>` for each channel, serves hora's page itself in its **Plugins** section, and forwards the page's requests to hora, each with a context the node signs for you. hora serves its operator API only to requests carrying a valid one, in place of the Origin check the standalone server makes.

Agents get hora's operations as MCP tools, named `hora__<op>` on the node: every operation in the table above except the operator-only ones (`time_confirm`, `proposal_accept`, `proposal_reject`, `project_create`, `project_update`, `timezone_set`), which stay in hora's page because they are your decisions about agents' work or how it is billed. The node signs who made each call, and hora records the harness it names as the author (`agent:<harness id>`, such as `agent:external` for a harness you run yourself through the node's external door), not a name the agent picked. The Tracon session the node names is recorded beside it, in its own `session` field, on every write through the plugin: the entry an agent logs or starts, each revision (edits, timers, deletions, confirmations), and each proposal and its decision. The read tools (`time_show`, `time_list`, `time_history`, `time_proposals`) return it so an agent can cite the session behind a change, and the page shows it in an entry's history. A revision that applied an accepted proposal also gives the proposing session as `proposed_session`. Writes through the standalone server, the agent API or `agent_listen` record no session. The same rules apply: an agent's entry is a draft until you confirm it, and a change to a confirmed entry is a proposal. Since hora is where you review an agent's time, the node's `[[plugin]]` entry can allow the tools without asking:

```toml
[[plugin]]
name = "hora"
allow = ["time_*"]
```

The node starts hora with an empty environment, so it is configured by an optional `<data>/plugin.toml`:

```toml
# The directory holding hora.sqlite3. Default: the data directory itself. Use
# an absolute path (there is no HOME to expand ~); a relative one is from the
# data directory.
data_dir = "/home/you/.local/share/hora"
# Serve the agent API on this address, for the hora CLI. 127.0.0.1 only.
# Default: off, so agents reach this instance only through its tools.
agent_listen = "127.0.0.1:4530"
```

Pointing `data_dir` at the standalone database keeps your entries in place. On a channel that more than one node holds, read [Replicated data](#replicated-data) first: a node that takes the data from another must not set `data_dir`. Stop the standalone server first (`systemctl --user disable --now hora.socket hora.service`): `agent_listen` on 4530 would collide with it, and two servers shouldn't share one database. With `agent_listen` set, the CLI keeps working as before (`HORA_URL` if the port isn't 4530), with the same agent checks as standalone; that port serves nothing else. The plugin socket refuses `/api/agent/*`, since every request on it is yours.

`agent_listen` is open only while the node runs hora. The node starts a plugin when it is first needed (its page is opened or a tool is called) and stops it after the `[[plugin]]` entry's `idle_timeout_secs` without use (900 by default), so a CLI call can find nothing listening, after a node restart say. Raise `idle_timeout_secs` to keep hora up once started, or have agents use the tools.

Dates and naive times are read in hora's [time zone](#using-it) setting, or the host's zone when it is unset. The node starts hora with an empty environment, so `TZ` can't be passed: on a host in UTC, set the zone in hora's page.

### Replicated data

hora declares `replica = "snapshot"` (Tracon 0.69 or later): on a channel held by several nodes, one node owns hora's data, named in the node's Settings › Channels › Plugins, and the others keep a read copy and send writes to the owner.

- **The owner** runs hora as above. A few seconds after each write tool's call, and every ten minutes, the node runs `hora export --data <data dir> --out <empty dir>`. It copies the database `serve` uses (after `plugin.toml`'s `data_dir`, if set) with `VACUUM INTO`, which is safe while `serve` runs, into `<out>/hora.sqlite3`: one file in rollback journal mode, no WAL or SHM beside it, at this build's schema. It prints `{"schema": N}` as its last line, the database's `PRAGMA user_version`, which the manifest declares as `data_schema`. Neither `plugin.toml` nor anything else in the data directory is copied. An export with no database to copy fails rather than send an empty one.
- **Every other node** starts `hora serve --socket <path> --data <read copy> --read-only`. hora loads the copy into memory (bringing a copy from an older hora up to date there) and never writes to its directory. It reads no `plugin.toml` and opens no `agent_listen`. Reads and the page work as on the owner, and the page says it is a read copy. Every write, from a tool, the page or an agent API, is refused with `403` and `{"error": "read_only"}`, saying that writes go to the node that owns the data. When a newer copy arrives, the node restarts hora on it.

How a tool call off the owner is answered, each tool's `replica` in `tracon-plugin.toml`:

| Tools | `replica` | Why |
|---|---|---|
| `time_overview`, `time_projects`, `time_list`, `time_show`, `time_history`, `time_status`, `time_summary`, `time_export`, `time_proposals` | `read` | Answered from the read copy, which the node says is a few seconds to minutes old. |
| `time_log` | `queue` | An agent's entry is a draft the operator confirms later, so nothing waits on it. |
| `time_edit`, `time_delete`, `time_propose` | `queue` | Each names the version it was made against: a write that waited applies only if the entry is unchanged, and is refused otherwise. |
| `time_start`, `time_stop` | `queue` | hora takes the start or end from when the call was made, so a timer queued while the owner was away still starts or stops when the agent asked. |
| `time_withdraw` | `queue` | Withdrawing late is harmless; if the operator decided first, the withdrawal is refused. |

No tool is `owner`: none needs the owner's answer before the caller can go on, and holding a write while the owner is away keeps an agent's time instead of losing it. A queued call answers `{"state": "queued", "operation_id": ...}`, and Tracon's `plugin_write_status` tool reports what became of it.

A write another node sent the owner names that node and when the call was made (`caller.node` and `caller.called_ms`). hora records the node beside the session, as `node` on the entry it creates, its revision and a proposal (`decided_node` for a withdrawal), and the page shows it in an entry's history. Where an operation takes the time from the clock, it takes the call's time instead, never later than the owner's own clock: a timer's start or stop with no `started_at` or `ended_at`, and the date of a log that gives none. Revision times stay when the owner applied the change.

#### Where the data lives, and moving it

The read copy is the database alone, and a node that takes the data from another (a move in Settings › Channels › Plugins) replaces its data directory with the last snapshot, so the owner's database is `<data dir>/hora.sqlite3`. **Don't set `data_dir` on a node that owns the data from a snapshot**: it would point hora away from the channel's data. hora refuses to start, and to export, when `plugin.toml` sets a `data_dir` elsewhere while `<data dir>/hora.sqlite3` exists, and says to remove `data_dir`. A `plugin.toml` with only `agent_listen` is fine; the move does not carry one over, so add it again on the new owner if wanted.

To move hora's data off a node that kept its standalone database through `data_dir`, as in [As a Tracon plugin](#as-a-tracon-plugin):

1. Update hora on every node of the channel to a release with replicated data and the time zone setting, at the same time: a node whose hora reads an older data schema serves no read copy of a newer one. Each node needs Tracon 0.69 or later.
2. Name the node with the database the owner first. Its export follows `data_dir`, so the other nodes get your entries as their read copy.
3. **Set the time zone before moving the data to a UTC host** (Projects › Time zone, on the current owner). Unset, the new owner would fall back to its own zone, and on a host in UTC it would record UTC offsets and change days at UTC midnight.
4. Move the data to the node that should own it. Its data directory becomes the snapshot; leave `data_dir` unset there.
5. On the old owner, remove `data_dir` from `plugin.toml` (or the file). As a read copy it ignores the file, but were it named owner again without a move, `data_dir` would bring back the old database. The standalone database stays where it was as a backup; nothing reads it any more.

A read copy serves no `agent_listen`, so the hora CLI works only against the owner. Times are recorded from the owner's clock, in hora's time zone setting: a read copy answers with the copy's setting, and setting it there is refused like any write.

## On Cloudflare

`worker/` is hora as a Cloudflare Worker over D1: the same page, operations and rules, on one host behind Cloudflare Access, so nothing has to be running at home. It will replace the plugin; until your data has moved, the plugin is the real one.

- **The page and `/api/`** are yours: only a person Access signed in gets them. It installs as an app from the browser.
- **`/mcp`** is for agents: the tools in the table above, with the same names and inputs. Whoever calls it is an agent, even through an MCP client you signed in to yourself, so what it logs is a draft. The author is `agent:<name>`, where the name is the one `AGENTS` in `worker/wrangler.jsonc` gives the Access service token (its client ID if none), or your email for a client you signed in. What the client calls itself is kept beside it as `client`, unverified.
- **The time zone must be set** (Projects › Time zone, or an import) before anything is recorded: a Worker has no host zone to fall back to.

To set it up:

1. `bunx wrangler d1 create hora` in `worker/`, and put the ID in `worker/wrangler.jsonc`.
2. Create an Access application for the host in `wrangler.jsonc`, with an Allow policy for you and a Service Auth policy for each agent's service token. Put its audience tag in `ACCESS_AUD` (every request is refused while that is empty) and the tokens' names in `AGENTS`.
3. Add the repository secrets `CLOUDFLARE_API_TOKEN` (Workers and D1 edit) and `CLOUDFLARE_ACCOUNT_ID`, and run the `deploy` workflow.

In Tracon, `/mcp` is an `[[mcp_server]]` whose `headers` send the service token as `CF-Access-Client-Id` and `CF-Access-Client-Secret`.

### Moving your data there

1. On the node that owns the data, run `hora export --data <data dir> --json > hora.json`. It is safe while hora runs. With no time zone set, pass `--timezone <Area/City>`.
2. On the new hora's page, open Projects and choose that file under **Bring your data**. It goes only into an empty hora, whole or not at all, and keeps every ID, version, history entry and recorded offset.
3. Compare the Summary totals on both, then stop using the old one. Anything logged there after the export is not carried over.

## Data

The database is the source of truth; exports are copies. Other tools (an invoicing app) may read it while hora runs; they should not write it. Its schema, `PRAGMA user_version` 3 (an older database is upgraded in place when hora starts; schema 3 added `setting`, so a hora release that knows only schema 2 refuses the database afterwards, and going back means restoring a backup). The `session` and `node` columns are nullable additions hora makes on open when they are missing, without moving `user_version` or rewriting rows, so an older hora still opens the database and leaves them null. `user_version` is the data schema an export prints and the manifest's `data_schema`:

| Table | Columns |
|---|---|
| `project` | `id`, `slug` (unique, stable), `name`, `client`, `billable_default`, `archived`, `version`, `created_at`, `updated_at` |
| `entry` | `id` (UUID v7, stable), `project_id`, `date` (local `YYYY-MM-DD`), `started_at` and `ended_at` (RFC 3339 with the recorded offset, or null), `start_ms` and `end_ms` (epoch ms), `minutes` (null while a timer runs), `description`, `billable`, `state` (`draft` or `confirmed`), `author`, `session` (the Tracon session that created it, or null), `node` (the Tracon node that session ran on, for a write another node sent the owner, or null), `refs_json`, `import_key`, `deleted_at` (deleted entries are kept), `version`, `created_at`, `updated_at` |
| `revision` | `id`, `entry_id`, `version`, `actor`, `via` (`ui` or `agent`), `action` (`create`, `update`, `confirm`, `delete`, `start`, `stop`), `changes_json` (`{field: [before, after]}`), `reason`, `at`, `proposal_id` and `proposed_by` (set when the change was an accepted proposal; `actor` is then who accepted it), `session` (the Tracon session that made the change, or null), `node` (as on `entry`) |
| `setting` | `key`, `value`, `updated_by`, `updated_at`: the operator's settings. `timezone` holds the IANA zone; no row means the host's zone. |
| `proposal` | `id`, `entry_id`, `entry_version` (the version it was made against), `action` (`update` or `delete`), `input_json` (the edit to apply), `changes_json` (`{field: [before, after]}`), `reason`, `author`, `session`, `node`, `state` (`pending`, `accepted`, `rejected`, `withdrawn`), `note`, `decided_by`, `decided_session`, `decided_node`, `created_at`, `decided_at` |

Billable time is `state = 'confirmed' AND billable = 1 AND deleted_at IS NULL AND minutes IS NOT NULL`. hora keeps no rates, invoices or billed flags; an invoicing tool keys its own records on entry IDs.

## Importing from kritee

```sh
hora import kritee ~/Downloads/kritee --timezone America/New_York \
  --zone 2026-06-24=Europe/Berlin --zone 2026-08-20=America/New_York --dry-run
```

kritee stored times without an offset. Its timer entries are UTC; typed entries are wall-clock time wherever you were. `--timezone` is the default for typed times and each `--zone DATE=Area/City` applies from that date on. `--dry-run` prints what would be sent. Add the projects in the UI first. Entries arrive as drafts by the agent you name, keyed by their kritee IDs, so the import can be re-run.

## Development

```sh
bun run --cwd spa build
cargo build --locked
cargo test --locked
cargo clippy --all-targets
bun run --cwd spa check
bun test --cwd spa
```

`bun run --cwd spa dev` serves the UI with hot reload and proxies `/api` to a hora on port 4530. Operations live in `src/ops.rs`, every rule about who may change what in `src/store.rs`, and where the caller is decided in `actor_for` in `src/http.rs` (HTTP) and `Caller::actor` in `src/contract.rs` (plugin tool calls). Plugin mode is in `src/plugin.rs` and the signed-context check in `src/contract.rs`; `tests/plugin.rs` runs the built binary as a node would, and `tests/package.rs` runs the release archive's layout behind a stand-in for the node's proxy. `tests/replica.rs` covers replicated data: an export served `--read-only`, every write refused there, and writes another node sent the owner. `tests/timezone.rs` runs hora as on a host in UTC with a zone set. `worker/` has its own checks (`bun install`, `bun run typecheck` and `bun run test` there), and `bun run dev` runs it on localhost with a stand-in for Access, after building the page. Its operations are `worker/src/ops.json`; `tests/worker.rs` fails when they differ from `src/ops.rs`. Every local-time decision goes through `time::Zone`; nothing else reads chrono's `Local`. The SPA uses only relative URLs, since the node serves it under a path prefix.

Releases are cut by release-please from conventional-commit PR titles. Merging its release PR tags `v<version>`, and `release.yml` attaches `hora-<version>-<target>.tar.gz` (the manifest, `bin/hora` and `ui/`) for each target with `checksums.txt`.

## License

[MIT](LICENSE)
