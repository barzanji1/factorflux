import { csvCell } from "./brokerActivity";
import { portalReportPdf } from "./portalReportPdf";
import { definitions, heading, display, type Result } from "../../shared/brokerReports";
import type { BrokerFilters } from "./brokerReports";
export function brokerExport(filters: BrokerFilters, result: Result) {
  const { columns, title, date } = definitions[filters.kind];
  const header = columns.map((k) => heading(filters.kind, k));
  const lines = result.rows.map((row) => columns.map((k) => display(row, k)));
  if (filters.format === "csv")
    return [header, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
  // Break long histories into continuation rows rather than truncating events.
  const pages = lines.flatMap((line) => {
    const cells = line.map((v) => v.split("\n"));
    return Array.from({ length: Math.ceil(Math.max(...cells.map((c) => c.length)) / 5) }, (_, i) =>
      cells.map((v, j) => (j === 0 ? line[0] : v.slice(5 * i, 5 * i + 5).join("\n"))),
    );
  });
  return portalReportPdf(filters, result.today, "Broker " + title, date, header, pages, result.total);
}
