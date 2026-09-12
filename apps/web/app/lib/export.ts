import { listTableRows } from "./api";
import type { TableRowRecord } from "./api";

export type ExportFormat = "csv" | "tsv" | "json" | "jsonl";

const EXPORT_BATCH = 500;
const EXPORT_MAX_ROWS = 100_000;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toDelimited(columns: string[], rows: TableRowRecord[], sep: string): string {
  const lines = [columns.map((c) => csvCell(c)).join(sep)];
  for (const r of rows) {
    lines.push(columns.map((c) => csvCell(r.data[c])).join(sep));
  }
  return lines.join("\n");
}

export async function fetchAllRows(connId: string, table: string): Promise<TableRowRecord[]> {
  const all: TableRowRecord[] = [];
  let offset = 0;
  let total = Infinity;
  for (let i = 0; i < EXPORT_MAX_ROWS / EXPORT_BATCH + 1 && offset < total; i++) {
    const page = await listTableRows(connId, table, EXPORT_BATCH, offset);
    total = page.total;
    all.push(...page.rows);
    if (all.length >= total || page.rows.length < EXPORT_BATCH) break;
    offset += page.rows.length;
  }
  return all;
}

export function buildExportContent(
  fmt: ExportFormat,
  columns: string[],
  rows: TableRowRecord[],
): { content: string; mime: string; ext: string } {
  switch (fmt) {
    case "csv":
      return { content: toDelimited(columns, rows, ","), mime: "text/csv", ext: "csv" };
    case "tsv":
      return { content: toDelimited(columns, rows, "\t"), mime: "text/tab-separated-values", ext: "tsv" };
    case "jsonl":
      return { content: rows.map((r) => JSON.stringify(r.data)).join("\n"), mime: "application/x-ndjson", ext: "jsonl" };
    case "json":
    default:
      return { content: JSON.stringify(rows.map((r) => r.data), null, 2), mime: "application/json", ext: "json" };
  }
}

export function downloadFile(filename: string, content: string, mime: string, bom: boolean) {
  const blob = new Blob([bom ? "\uFEFF" + content : content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}