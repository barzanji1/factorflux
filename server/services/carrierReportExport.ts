import PDFDocument from "pdfkit";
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
  const doc = new PDFDocument({ layout: "landscape", size: "LETTER", margin: 32 });
  const parts: Buffer[] = [];
  return new Promise((resolve, reject) => {
    doc.on("data", (chunk) => parts.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(parts)));
    const { title, columns, date } = reports[f.kind];
    const width = (doc.page.width - 64) / columns.length;
    let y = 0;
    function header() {
      doc
        .font("Helvetica-Bold")
        .fontSize(15)
        .fillColor("#102d40")
        .text(`Trucking Pros Financial  /  ${title}`, 32, 30);
      doc
        .font("Helvetica")
        .fontSize(9)
        .text(
          `${date} dates: ${f.from || "Start"} to ${f.to || "Present"}   |   As of ${result.today} (Denver)   |   ${result.total} records   ${f.band || ""}   ${f.q || ""}`,
          32,
          55,
        );
      y = doc.y + 12;
      doc.font("Helvetica-Bold");
      columns.forEach((k, i) => doc.text(columnTitle(f.kind, k), 32 + i * width, y, { width: width - 6 }));
      doc.font("Helvetica");
      y += 22;
    }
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
    header();
    for (const row of result.rows) {
      const values = rowValues(row);
      const height = Math.max(...values.map((v) => doc.heightOfString(v, { width: width - 6 }))) + 13;
      if (y + height > 568) {
        doc.addPage();
        header();
      }
      doc
        .moveTo(32, y - 6)
        .lineTo(760, y - 6)
        .strokeColor("#bdcdd5")
        .stroke();
      values.forEach((v, i) => doc.text(v, 32 + i * width, y, { width: width - 6 }));
      y += height;
    }
    if (!result.total) doc.text("No matching records.", 32, y);
    doc.end();
  });
}
