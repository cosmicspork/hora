// Every action hora offers, named and described once in ops.json with its
// input schema. The page's API and the MCP tools are both this list.
import { forbidden, HoraError } from "./errors";
import type { Writer } from "./model";
import OPS from "./ops.json";
import { check, type Schema } from "./schema";
import type { Store } from "./store";
import { exportEntries } from "./export";

export interface Op {
  name: string;
  description: string;
  writes: boolean;
  /** Refused for agents, and not a tool. */
  operator_only: boolean;
  input_schema: Schema;
}

export const ops = OPS as unknown as Op[];

export const TOOLS = ops
  .filter((op) => !op.operator_only)
  .map((op) => ({
    name: op.name,
    description: op.description,
    inputSchema: op.input_schema,
    annotations: { readOnlyHint: !op.writes },
  }));

// Arguments reach these checked against the operation's schema.
const RUN: Record<string, (store: Store, by: Writer, args: any) => Promise<unknown>> = {
  time_overview: (s) => s.state(),
  time_projects: (s) => s.projects(),
  time_list: (s, _, a) => s.entries(a),
  time_show: (s, _, a) => s.entry(a.id),
  time_history: (s, _, a) => s.history(a.id),
  time_status: async (s) => ({ running: await s.running() }),
  time_summary: (s, _, a) => s.summary(a),
  time_export: (s, _, a) => exportEntries(s, a),
  time_log: (s, by, a) => s.log(by, a),
  time_edit: (s, by, a) => s.edit(by, a),
  time_delete: (s, by, a) => s.delete(by, a),
  time_start: (s, by, a) => s.start(by, a),
  time_stop: (s, by, a) => s.stop(by, a),
  time_propose: (s, by, a) => s.propose(by, a),
  time_proposals: (s, _, a) => s.proposals(a),
  time_withdraw: (s, by, a) => s.withdraw(by, a),
  proposal_accept: (s, by, a) => s.accept(by, a),
  proposal_reject: (s, by, a) => s.reject(by, a),
  time_confirm: (s, by, a) => s.confirm(by, a),
  project_create: (s, by, a) => s.createProject(by, a),
  project_update: (s, by, a) => s.updateProject(by, a),
  timezone_set: (s, by, a) => s.setTimezone(by, a),
};

export async function dispatch(store: Store, by: Writer, name: string, args: unknown): Promise<unknown> {
  const op = ops.find((o) => o.name === name);
  if (!op) throw new HoraError(404, "unknown_operation", `no operation \`${name}\``);
  if (op.operator_only && !by.operator) throw forbidden(`\`${name}\` is for the operator only.`);
  const input = args ?? {};
  check(op.input_schema, input);
  return RUN[name]!(store, by, input);
}
