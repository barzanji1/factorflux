import { pool } from "../db";
import { LOAD_TYPES, isLoadType, type LoadType } from "../../shared/load-types";

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** Broker eligibility comes only from the staff-managed broker categories. */
const BROKER_CATEGORY_SLUGS: Record<LoadType, string[]> = {
  otr_load: ["otr", "otr_load"],
  dump_truck_ticket: ["dump", "dump_truck_ticket"],
  hotshot: ["hotshot"],
  other: ["other"],
};
// $1 is always the slug list for the requested load type.
const ELIGIBLE = `b.status='active' AND EXISTS (SELECT 1 FROM broker_category_assignments a
  JOIN broker_categories k ON k.id=a.category_id WHERE a.broker_id=b.id AND k.active AND lower(k.slug)=ANY($1::text[]))`;

/**
 * Carrier app builds released before load-type filtering send no load type when
 * searching brokers and have no acknowledgment to send. They keep working, with
 * the same load-type and broker checks, until CARRIER_LEGACY_CLIENTS=off.
 */
export const legacyCarrierClientsAllowed = () => process.env.CARRIER_LEGACY_CLIENTS !== "off";

/** The company record plus its active carrier categories. Nothing is inferred when both are empty. */
export async function permittedLoadTypes(carrierId: number, db: Queryable = pool): Promise<LoadType[]> {
  const { rows } = await db.query(`SELECT cargo_type AS type FROM clients WHERE id=$1
    UNION SELECT k.cargo_type FROM carrier_category_assignments a JOIN carrier_categories k ON k.id=a.category_id
    WHERE a.client_id=$1 AND k.active`, [carrierId]);
  const found = new Set(rows.map(row => row.type).filter(isLoadType));
  return LOAD_TYPES.filter(type => found.has(type));
}

export async function isEligibleBroker(brokerId: number, loadType: LoadType, db: Queryable = pool) {
  const { rows } = await db.query(`SELECT 1 FROM brokers b WHERE ${ELIGIBLE} AND b.id=$2`, [BROKER_CATEGORY_SLUGS[loadType], brokerId]);
  return rows.length === 1;
}

export async function searchEligibleBrokers(loadType: LoadType | LoadType[], search: string, limit: number, offset: number, db: Queryable = pool) {
  const values = [[loadType].flat().flatMap(type => BROKER_CATEGORY_SLUGS[type]), `%${search.replace(/[\\%_]/g, "\\$&")}%`];
  const where = `${ELIGIBLE} AND b.name ILIKE $2 ESCAPE '\\'`;
  const [items, total] = await Promise.all([
    db.query(`SELECT b.id,b.name FROM brokers b WHERE ${where} ORDER BY b.name,b.id LIMIT $3 OFFSET $4`, [...values, limit, offset]),
    db.query(`SELECT count(*)::int AS n FROM brokers b WHERE ${where}`, values),
  ]);
  return { items: items.rows as { id: number; name: string }[], total: total.rows[0].n as number };
}

/** From this carrier's own recorded invoices and submissions; empty when there is no history. */
export async function frequentBrokers(carrierId: number, loadType: LoadType, db: Queryable = pool) {
  const { rows } = await db.query(`SELECT b.id,b.name FROM (
      SELECT broker_id FROM invoices WHERE client_id=$2 AND broker_id IS NOT NULL AND status NOT IN ('draft','rejected')
      UNION ALL
      SELECT broker_id FROM carrier_submissions s WHERE carrier_id=$2 AND broker_id IS NOT NULL AND status NOT IN ('draft','rejected')
        AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.client_id=s.carrier_id AND i.load_number=s.load_number)
    ) h JOIN brokers b ON b.id=h.broker_id WHERE ${ELIGIBLE}
    GROUP BY b.id,b.name ORDER BY count(*) DESC,b.name,b.id LIMIT 5`, [BROKER_CATEGORY_SLUGS[loadType], carrierId]);
  return rows as { id: number; name: string }[];
}

/** A branch is only required from brokers that actually have one. */
export async function brokerHasBranches(brokerId: number, db: Queryable = pool) {
  const { rows } = await db.query("SELECT 1 FROM broker_branches WHERE broker_id=$1 AND status='active' LIMIT 1", [brokerId]);
  return rows.length === 1;
}

/** Preflight text is written for staff and can name internal record numbers. */
export function carrierSafeAlerts(alerts: any[]) {
  return alerts.map(alert => {
    const code = String(alert.code);
    const [title, message] = code.startsWith("DUPLICATE")
      ? ["Possible duplicate load", "A similar load is already on file. Contact TPF if this is a different load."]
      : code.startsWith("CARRIER_MANUAL_ALERT") || code.startsWith("BROKER_MANUAL_ALERT") ? [alert.title, alert.message]
      : code === "AUTHORITY_INACTIVE" ? ["Broker authority check", alert.severity === "block"
        ? "This broker cannot be used right now. Contact TPF." : "TPF could not confirm this broker's authority status."]
      : code.startsWith("CARRIER_") ? ["Account review", "TPF will review your account activity with this load."]
      : ["Broker review", "TPF has a review note on this broker. TPF reviews every load before funding."];
    return { code, severity: alert.severity, title, message };
  });
}
