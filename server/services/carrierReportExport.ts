import { portalReportPdf } from "./portalReportPdf";
import { csvCell } from "./brokerActivity";
import {
  reports,
  columnTitle,
  monetary,
  type ReportResult,
  type ReportRow,
} from "../../shared/carrierReports";
import type { ReportFilters } from "./carrierReports";

export function reportCsv(f: ReportFilters, result: ReportResult) {
  const columns = reports[f.kind].columns;
  const header = [...columns.map((k) => columnTitle(f.kind, k)), "Carrier invoice", "Load", "Currency"];
  const lines = result.rows.map((row) => [
    ...columns.map((k) => row[k] ?? (k === "due" ? "Missing due date" : "Not recorded")),
    row.reference,
    row.load,
    row.currency,
  ]);
  return [header, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function reportPdf(f: ReportFilters, result: ReportResult): Promise<Buffer> {
  const { title, columns, date } = reports[f.kind];
  function rowValues(row: ReportRow) {
    return columns.map((k) => {
      if (k === "invoice")
        return [row.invoice, row.reference && `Ref: ${row.reference}`, row.load && `Load: ${row.load}`]
          .filter(Boolean)
          .join("\n");
      return monetary.has(k)
        ? `${row.currency} ${row[k]}`
        : (row[k] ?? (k === "due" ? "Missing due date" : "Not recorded"));
    });
  }
  return portalReportPdf(
    f,
    result.today,
    title,
    date,
    columns.map((k) => columnTitle(f.kind, k)),
    result.rows.map(rowValues),
  );
}
