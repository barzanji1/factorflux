import fs from "node:fs";
import path from "node:path";
import pg from "pg";

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        inQ = false;
      } else {
        field += c;
      }
    } else {
      if (c === '"') {
        inQ = true;
      } else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        field = "";
        if (row.length > 1 || row[0] !== "") rows.push(row);
        row = [];
      } else {
        field += c;
      }
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const norm = (s: string | null | undefined) => (s || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
const normMc = (s: string | null | undefined) => (s || "").replace(/[^0-9]/g, "").replace(/^0+/, "");

async function main() {
  const connStr = process.env.DATABASE_URL;
  if (!connStr) throw new Error("DATABASE_URL is required");
  const pool = new pg.Pool({ connectionString: connStr });

  const carrierCsvFile = "attached_assets/260909053407_aaa-carrier_formidable_entries_1788968011220.csv";
  const brokerCsvFile = "attached_assets/260909053353_aaa-brokers_formidable_entries_1788968011220.csv";

  try {
    // 1. Reuse existing carrier_categories (OTR / otr_load, Dump / dump_truck_ticket) without duplication
    const carrierCats = (
      await pool.query<{ id: number; name: string; slug: string }>(
        "SELECT id, name, slug FROM carrier_categories WHERE slug IN ('otr_load', 'dump_truck_ticket')",
      )
    ).rows;
    const carrierCatBySlug = new Map(carrierCats.map((c) => [c.slug, c]));
    if (!carrierCatBySlug.has("otr_load") || !carrierCatBySlug.has("dump_truck_ticket")) {
      throw new Error("Expected existing carrier_categories slugs otr_load and dump_truck_ticket");
    }

    const dbClients = (
      await pool.query<{ id: number; name: string; mc_number: string | null; dot_number: string | null }>(
        "SELECT id, name, mc_number, dot_number FROM clients",
      )
    ).rows;
    const clientByMc = new Map<string, number>();
    const clientByDot = new Map<string, number>();
    const clientByName = new Map<string, number>();
    for (const c of dbClients) {
      if (normMc(c.mc_number)) clientByMc.set(normMc(c.mc_number), c.id);
      if (normMc(c.dot_number)) clientByDot.set(normMc(c.dot_number), c.id);
      if (norm(c.name)) clientByName.set(norm(c.name), c.id);
    }

    const cCsv = parseCsv(fs.readFileSync(path.resolve(carrierCsvFile), "utf8"));
    const cHdr = cCsv[0];
    const invIdxs = cHdr.map((h, i) => (h === "Invoicing Type" ? i : -1)).filter((i) => i >= 0);
    const legalIdx = cHdr.indexOf("Legal Name");
    const prefIdx = cHdr.indexOf("Preferred Name");
    const mcIdx = cHdr.indexOf("MC#");
    const dotIdx = cHdr.indexOf("DOT#");

    const carrierPairs: Array<[number, number]> = [];
    const seenCarrierPairs = new Set<string>();
    let carrierOtrMatched = 0;
    let carrierDumpMatched = 0;

    for (const r of cCsv.slice(1)) {
      const types = new Set(invIdxs.map((i) => (r[i] || "").trim()).filter(Boolean));
      if (types.size === 0) continue;
      const clientId =
        (normMc(r[mcIdx]) && clientByMc.get(normMc(r[mcIdx]))) ||
        (normMc(r[dotIdx]) && clientByDot.get(normMc(r[dotIdx]))) ||
        (norm(r[legalIdx]) && clientByName.get(norm(r[legalIdx]))) ||
        (norm(r[prefIdx]) && clientByName.get(norm(r[prefIdx])));
      if (!clientId) continue;

      if (types.has("OTR")) {
        const catId = carrierCatBySlug.get("otr_load")!.id;
        const key = `${clientId}:${catId}`;
        if (!seenCarrierPairs.has(key)) {
          seenCarrierPairs.add(key);
          carrierPairs.push([clientId, catId]);
          carrierOtrMatched++;
        }
      }
      if (types.has("Dump")) {
        const catId = carrierCatBySlug.get("dump_truck_ticket")!.id;
        const key = `${clientId}:${catId}`;
        if (!seenCarrierPairs.has(key)) {
          seenCarrierPairs.add(key);
          carrierPairs.push([clientId, catId]);
          carrierDumpMatched++;
        }
      }
    }

    let carrierInserted = 0;
    if (carrierPairs.length > 0) {
      const clientIds = carrierPairs.map((p) => p[0]);
      const catIds = carrierPairs.map((p) => p[1]);
      const ins = await pool.query(
        `INSERT INTO carrier_category_assignments (client_id, category_id)
         SELECT * FROM unnest($1::int[], $2::int[])
         ON CONFLICT (client_id, category_id) DO NOTHING`,
        [clientIds, catIds],
      );
      carrierInserted = ins.rowCount ?? 0;
    }

    // 2. Ensure Broker Categories (OTR / otr, Dump / dump) idempotently without duplication
    await pool.query(
      `INSERT INTO broker_categories (name, slug, description, active)
       VALUES
         ('OTR', 'otr', 'Over-the-road freight brokers (recovered from Formidable broker export)', TRUE),
         ('Dump', 'dump', 'Dump truck and aggregate brokers (recovered from Formidable broker export)', TRUE)
       ON CONFLICT (slug) DO NOTHING`,
    );
    const brokerCats = (
      await pool.query<{ id: number; name: string; slug: string }>(
        "SELECT id, name, slug FROM broker_categories WHERE slug IN ('otr', 'dump')",
      )
    ).rows;
    const brokerCatBySlug = new Map(brokerCats.map((c) => [c.slug, c]));

    const dbBrokers = (
      await pool.query<{ id: number; name: string; mc_number: string | null }>(
        "SELECT id, name, mc_number FROM brokers",
      )
    ).rows;
    const brokerByMc = new Map<string, number>();
    const brokerByName = new Map<string, number>();
    for (const b of dbBrokers) {
      if (normMc(b.mc_number)) brokerByMc.set(normMc(b.mc_number), b.id);
      if (norm(b.name)) brokerByName.set(norm(b.name), b.id);
    }

    const bCsv = parseCsv(fs.readFileSync(path.resolve(brokerCsvFile), "utf8"));
    const bHdr = bCsv[0];
    const bNameIdx = bHdr.indexOf("Name");
    const bMcIdx = bHdr.indexOf("MC#");
    const bDumpIdx = bHdr.indexOf("Dump?");
    const bOtrIdx = bHdr.indexOf("OTR?");

    const brokerPairs: Array<[number, number]> = [];
    const seenBrokerPairs = new Set<string>();
    let brokerOtrMatched = 0;
    let brokerDumpMatched = 0;

    for (const r of bCsv.slice(1)) {
      const isDump = (r[bDumpIdx] || "").trim().toLowerCase() === "yes";
      const isOtr = (r[bOtrIdx] || "").trim().toLowerCase() === "yes";
      if (!isDump && !isOtr) continue;
      const brokerId =
        (normMc(r[bMcIdx]) && brokerByMc.get(normMc(r[bMcIdx]))) ||
        (norm(r[bNameIdx]) && brokerByName.get(norm(r[bNameIdx])));
      if (!brokerId) continue;

      if (isOtr) {
        const catId = brokerCatBySlug.get("otr")!.id;
        const key = `${brokerId}:${catId}`;
        if (!seenBrokerPairs.has(key)) {
          seenBrokerPairs.add(key);
          brokerPairs.push([brokerId, catId]);
          brokerOtrMatched++;
        }
      }
      if (isDump) {
        const catId = brokerCatBySlug.get("dump")!.id;
        const key = `${brokerId}:${catId}`;
        if (!seenBrokerPairs.has(key)) {
          seenBrokerPairs.add(key);
          brokerPairs.push([brokerId, catId]);
          brokerDumpMatched++;
        }
      }
    }

    let brokerInserted = 0;
    if (brokerPairs.length > 0) {
      const brokerIds = brokerPairs.map((p) => p[0]);
      const catIds = brokerPairs.map((p) => p[1]);
      const ins = await pool.query(
        `INSERT INTO broker_category_assignments (broker_id, category_id)
         SELECT * FROM unnest($1::int[], $2::int[])
         ON CONFLICT (broker_id, category_id) DO NOTHING`,
        [brokerIds, catIds],
      );
      brokerInserted = ins.rowCount ?? 0;
    }

    const totals = await pool.query(`
      SELECT
        (SELECT count(*)::int FROM carrier_categories) AS carrier_categories,
        (SELECT count(*)::int FROM carrier_category_assignments) AS carrier_assignments,
        (SELECT count(*)::int FROM broker_categories) AS broker_categories,
        (SELECT count(*)::int FROM broker_category_assignments) AS broker_assignments
    `);

    console.log(
      JSON.stringify(
        {
          carrierCsvFile,
          brokerCsvFile,
          carrierMatched: { OTR: carrierOtrMatched, Dump: carrierDumpMatched, newlyInserted: carrierInserted },
          brokerMatched: { OTR: brokerOtrMatched, Dump: brokerDumpMatched, newlyInserted: brokerInserted },
          totals: totals.rows[0],
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
