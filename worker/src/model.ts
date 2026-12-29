export type EntryState = "draft" | "confirmed";
export type ProposalState = "pending" | "accepted" | "rejected" | "withdrawn";
export type Grouping = "day" | "week" | "month";

/** Who is making a change. Decided once, in index.ts, from what Access signed. */
export interface Writer {
  operator: boolean;
  /** `operator`, or `agent:<name>` for the client Access let in. */
  label: string;
  /** What an MCP client calls itself, recorded beside the author. Unverified. */
  client: string | null;
}

export interface LogEntry {
  project: string;
  date?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  minutes?: number | null;
  description: string;
  billable?: boolean | null;
  refs?: string[];
  import_key?: string | null;
  reason?: string | null;
}

export interface EditEntry {
  id: string;
  version: number;
  project?: string | null;
  date?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  clear_times?: boolean;
  minutes?: number | null;
  description?: string | null;
  billable?: boolean | null;
  refs?: string[] | null;
  reason?: string | null;
}

export interface ProposeChange extends EditEntry {
  delete?: boolean;
  reason: string;
}

export interface ListEntries {
  from?: string | null;
  to?: string | null;
  project?: string | null;
  state?: EntryState | null;
}

export interface Warning {
  code: string;
  message: string;
  entry?: string;
}

export interface Entry {
  id: string;
  project: string;
  project_name: string;
  date: string;
  started_at: string | null;
  ended_at: string | null;
  minutes: number | null;
  running: boolean;
  description: string;
  billable: boolean;
  state: EntryState;
  author: string;
  session?: string;
  node?: string;
  client?: string;
  refs: string[];
  import_key: string | null;
  deleted: boolean;
  version: number;
  created_at: string;
  updated_at: string;
  warnings?: Warning[];
  pending_proposals?: number;
}

export interface Proposal {
  id: string;
  entry_id: string;
  entry_version: number;
  action: "update" | "delete";
  changes: unknown;
  reason: string;
  author: string;
  session?: string;
  node?: string;
  client?: string;
  state: ProposalState;
  note: string | null;
  decided_by: string | null;
  decided_session?: string;
  decided_node?: string;
  created_at: string;
  decided_at: string | null;
  stale: boolean;
  entry: Entry;
}
