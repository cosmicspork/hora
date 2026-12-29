import type { Entry } from "./model";
import type { Store } from "./store";

const cell = (value: string) => (/[,"\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

function toCsv(entries: Entry[]): string {
  const lines = entries.map((e) => {
    const minutes = e.minutes ?? 0;
    return [
      e.id, e.date, e.project, e.started_at ?? "", e.ended_at ?? "", String(minutes), (minutes / 60).toFixed(2), String(e.billable), e.state, e.author,
      e.description, e.refs.join(" "),
    ].map(cell).join(",");
  });
  return ["id,date,project,started_at,ended_at,minutes,hours,billable,state,author,description,refs", ...lines, ""].join("\n");
}

const toJsonl = (entries: Entry[]) => entries.map(({ warnings: _, ...entry }) => `${JSON.stringify(entry)}\n`).join("");

export async function exportEntries(store: Store, query: { format?: "csv" | "jsonl"; from?: string | null; to?: string | null; project?: string | null }) {
  const { format = "csv", ...range } = query;
  const entries = (await store.entries(range)).filter((e) => !e.running);
  return {
    format,
    filename: `hora-${entries[0]?.date ?? "empty"}-${entries.at(-1)?.date ?? "empty"}.${format}`,
    content_type: format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson; charset=utf-8",
    entries: entries.length,
    content: format === "csv" ? toCsv(entries) : toJsonl(entries),
  };
}
