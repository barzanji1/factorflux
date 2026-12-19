import PDFDocument from "pdfkit";
export function portalReportPdf(
  f: { from?: string; to?: string; band?: string; q?: string },
  today: string,
  title: string,
  date: string,
  columns: string[],
  rows: string[][],
  count = rows.length,
): Promise<Buffer> {
  const doc = new PDFDocument({ layout: "landscape", size: "LETTER", margin: 32 });
  const parts: Buffer[] = [];
  return new Promise((resolve, reject) => {
    doc.on("data", (chunk) => parts.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(parts)));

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
          `${date} dates: ${f.from || "Start"} to ${f.to || "Present"}   |   As of ${today} (Denver)   |   ${count} records   ${f.band || ""}   ${f.q || ""}`,
          32,
          55,
        );
      y = doc.y + 12;
      doc.font("Helvetica-Bold");
      columns.forEach((k, i) => doc.text(k, 32 + i * width, y, { width: width - 6 }));
      doc.font("Helvetica");
      y += 22;
    }
    header();
    for (const values of rows) {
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
    if (!rows.length) doc.text("No matching records.", 32, y);
    doc.end();
  });
}
