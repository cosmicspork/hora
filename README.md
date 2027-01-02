# hora

Time tracking for client hours. Agents propose entries; you confirm them. Every change records who made it.

hora is a Cloudflare Worker over D1, on one host behind Cloudflare Access: a page for you, and tools over MCP for agents. The page installs as an app from the browser.

## Using it

- **Week** shows each day's entries with totals: confirmed billable, confirmed other, and drafts. Add time to a day, or click an entry to edit it and see its history.
- **The timer bar** starts and stops a timer. One runs at a time. A timer running over 10 hours is flagged; open it to correct the start, or stop it and fix the end.
- **Drafts** lists what agents proposed, oldest first. Check each against its refs, edit what's off, and confirm them singly or in bulk. Above the drafts are agents' proposed changes to confirmed entries: each shows the fields before and after, with the agent's reason. Accept applies it as your edit; Reject leaves the entry alone. Either can carry a note for the agent. An entry with a pending proposal is marked in Week.
- **Summary** totals hours by day, week or month and project, and exports CSV or JSONL.
- **Projects** holds the slugs agents log against. A slug never changes, so other tools can key on it.

Times keep the offset they were recorded in, so an entry worked in New York still reads 20:30 after you fly to Berlin. A recorded offset that differs from the browser's is shown next to the time.

**Time zone.** hora decides local time in one IANA zone: what "today" is, how a time typed without an offset (`2026-11-07 17:40`) is read, the offset a timer's start and stop and a log record, the default date ranges of lists, and the date of a log that gives none. Set it under **Projects › Time zone** (only you can, not agents); nothing is recorded until it is set. `time_overview` and `/api/state` give it as `timezone`, with `utc_offset` and `today`. Changing it changes nothing already recorded: each entry keeps its own offset and date.

Overlapping entries, entries over 10 hours, and entries with no start time get warnings. Nothing is refused for them.

## For agents

Agents call hora's tools over MCP at `/mcp`, with a Cloudflare Access service token.

What agents can and can't do:

- An agent's entry is a **draft** until you confirm it. Agents may edit and delete drafts, never confirmed entries.
- To change or delete a confirmed entry, an agent **proposes** it with `time_propose`. A proposal needs a reason and is checked against the same rules as your own edit, but changes nothing until you accept it. An agent has at most one pending proposal per entry, and may withdraw it. If the entry changes before you decide, the proposal goes stale and can only be rejected. Proposals on drafts are refused: edit the draft instead.
- Only you confirm entries, accept or reject proposals, manage projects and set the time zone.
- An agent may stop only a timer an agent started.
- Times are RFC 3339 with an offset, kept as given, or `YYYY-MM-DD HH:MM` in hora's time zone (`time_overview` shows it). Give `minutes`, or a start and an end; minutes may be less than the span (breaks), never more.
- Cite evidence in refs: `workboard:<id>`, `jira:<KEY>`, `pr:<repo>#<n>`, `commit:<repo>@<sha>`, `kritee:<id>`, `tracon:<id>`, `issue:<...>`, or an http(s) URL.
- An `import_key` makes logging idempotent: a second entry with the same key is refused as a duplicate, so a backfill can be re-run.

Whoever calls `/mcp` is an agent, even through an MCP client you signed in to yourself, so what it logs is a draft. The author is `agent:<name>`, where the name is the one `AGENTS` in `worker/wrangler.jsonc` gives the Access service token (its client ID if none), or your email for a client you signed in. What the client calls itself is kept beside it as `client`, unverified.

In Tracon, `/mcp` is an `[[mcp_server]]` whose `headers` send the service token as `CF-Access-Client-Id` and `CF-Access-Client-Secret`.

### Operations

Every action is one operation in `worker/src/ops.json`. The page and the tools are both built from that list:

| Operation | Tool |
|---|---|
| `time_overview`, `time_projects`, `time_list`, `time_show`, `time_history`, `time_status`, `time_summary`, `time_proposals`, `time_export` | yes (read) |
| `time_log`, `time_edit`, `time_delete`, `time_start`, `time_stop`, `time_propose`, `time_withdraw` | yes (write) |
| `time_confirm`, `proposal_accept`, `proposal_reject`, `project_create`, `project_update`, `timezone_set` | no: operator only |

The page runs any of them with `POST /api/ops/<op>`, reads its state from `GET /api/state`, and downloads exports from `GET /api/export?format=&from=&to=&project=`. Only a person Access signed in gets the page and `/api/`; a service token is refused there.

## Setting it up

1. `bunx wrangler d1 create hora` in `worker/`, and put the ID in `worker/wrangler.jsonc`.
2. Create an Access application for the host in `wrangler.jsonc`, with an Allow policy for you and a Service Auth policy for each agent's service token. Put its audience tag in `ACCESS_AUD` (every request is refused while that is empty) and the tokens' names in `AGENTS`.
3. Add the repository secrets `CLOUDFLARE_API_TOKEN` (Workers and D1 edit) and `CLOUDFLARE_ACCOUNT_ID`, and run the `deploy` workflow. It applies D1 migrations, then deploys.

After that, every merge to `main` deploys.

## Moving data from the old hora

Until 0.10.0 hora was a local program and a Tracon plugin. It is gone from this repository, but its [releases](https://github.com/cosmicspork/hora/releases) stay, and 0.10.0 exports the data of any earlier one:

1. On the machine that holds the data, download [0.10.0](https://github.com/cosmicspork/hora/releases/tag/v0.10.0) for its platform and unpack it. Nothing has to be installed or updated: `bin/hora` reads the data as it is, and is safe to run while an older hora runs.
2. Run `bin/hora export --data <data dir> --json > hora.json`. The data directory is `<Tracon state dir>/plugins/data/hora/<channel>` for the plugin, and `~/.local/share/hora` for a standalone hora. With no time zone set, pass `--timezone <Area/City>`.
3. On the new hora's page, open Projects and choose that file under **Bring your data**. It goes only into an empty hora, whole or not at all, and keeps every ID, version, history entry and recorded offset.
4. Compare the Summary totals on both, then stop using the old one. Anything logged there after the export is not carried over.

## Data

The D1 database is the source of truth; exports are copies. Its schema is `worker/migrations/`:

| Table | Columns |
|---|---|
| `project` | `id`, `slug` (unique, stable), `name`, `client`, `billable_default`, `archived`, `version`, `created_at`, `updated_at` |
| `entry` | `id` (UUID v7, stable), `project_id`, `date` (local `YYYY-MM-DD`), `started_at` and `ended_at` (RFC 3339 with the recorded offset, or null), `start_ms` and `end_ms` (epoch ms), `minutes` (null while a timer runs), `description`, `billable`, `state` (`draft` or `confirmed`), `author`, `session` (the Tracon session that created it, on entries from when hora was a Tracon plugin, or null), `node` (the Tracon node that session ran on, from the same time, or null), `client` (what the MCP client called itself, unverified, or null), `refs_json`, `import_key`, `deleted_at` (deleted entries are kept), `version`, `created_at`, `updated_at` |
| `revision` | `id`, `entry_id`, `version`, `actor`, `via` (`ui` or `agent`), `action` (`create`, `update`, `confirm`, `delete`, `start`, `stop`), `changes_json` (`{field: [before, after]}`), `reason`, `at`, `proposal_id` and `proposed_by` (set when the change was an accepted proposal; `actor` is then who accepted it), `session` and `node` (as on `entry`), `client` |
| `setting` | `key`, `value`, `updated_by`, `updated_at`: the operator's settings. `timezone` holds the IANA zone. |
| `proposal` | `id`, `entry_id`, `entry_version` (the version it was made against), `action` (`update` or `delete`), `input_json` (the edit to apply), `changes_json` (`{field: [before, after]}`), `reason`, `author`, `session`, `node`, `client`, `state` (`pending`, `accepted`, `rejected`, `withdrawn`), `note`, `decided_by`, `decided_session`, `decided_node`, `created_at`, `decided_at` |

Billable time is `state = 'confirmed' AND billable = 1 AND deleted_at IS NULL AND minutes IS NOT NULL`. hora keeps no rates, invoices or billed flags; an invoicing tool keys its own records on entry IDs.

## Development

```sh
bun install --cwd spa && bun run --cwd spa build
cd worker
bun install
bun run typecheck
bun run test
bun run dev
```

`bun run dev` runs hora on `http://localhost:8787/` with a local D1 and a stand-in for Access. With it running, `bun run --cwd spa dev` serves the page with hot reload. The page's own checks are `bun run check` and `bun test` in `spa/`.

Operations are described in `worker/src/ops.json` and run in `worker/src/ops.ts`, every rule about who may change what is in `worker/src/store.ts`, and who is calling is decided in `worker/src/index.ts`.

## License

[MIT](LICENSE)
