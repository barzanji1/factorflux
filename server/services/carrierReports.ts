import { z } from "zod";
import { pool } from "../db";
import { ClientApiError } from "./clientApiCommon";
import {
  ageBands,
  reportKinds,
  reports,
  type ReportColumn,
  type ReportResult,
} from "../../shared/carrierReports";

const day = z
  .string()
  .date()
  .refine((d) => d >= "0001-01-01", "Invalid date");
const filters = z
  .object({
    kind: z.enum(reportKinds),
    page: z.coerce.number().int().min(1).max(10000000).default(1),
    from: day.optional(),
    to: day.optional(),
    q: z.string().trim().max(100).default(""),
    band: z.enum(ageBands).optional(),
    sort: z.string().optional(),
    direction: z.enum(["asc", "desc"]).optional(),
    format: z.enum(["csv", "pdf"]).optional(),
  })
  .strict();
export function reportFilters(input: unknown) {
  const f = filters.parse(input);
  const columns: readonly string[] = reports[f.kind].columns;
  if (
    (f.sort && !columns.includes(f.sort)) ||
    (f.band && f.kind !== "aging") ||
    (f.from && f.to && f.from > f.to)
  )
    throw new ClientApiError(400, "Invalid report filters.");
  return f;
}
export type ReportFilters = ReturnType<typeof reportFilters>;
const sortFields: Record<ReportColumn, string> = {
  band: "bucket",
  invoice: "invoice",
  date: "date",
  due: "due",
  status: "status",
  amount: "amount",
  balance: "balance",
  net: "net",
  activity: "activity",
  payment: "payment",
  value: "value",
};

// One statement keeps the page, counts and filtered monetary sums on one snapshot.
// Calendar invoice/due dates are stored without a time zone; payment timestamps
// from the funding workflow represent UTC instants.
export async function carrierReport(
  user: { id: number; carrierId: number },
  f: ReportFilters,
): Promise<ReportResult> {
  const kind = f.kind;
  const sort = sortFields[(f.sort || (kind === "aging" ? "band" : "date")) as ReportColumn];
  const order = `${sort} ${f.direction === "asc" || (!f.direction && kind === "aging") ? "ASC" : "DESC"} NULLS LAST, id DESC, event_id DESC`;
  const source =
    kind === "payments"
      ? `
    SELECT i.*, i.paid_on AS date, 'Carrier advance' AS activity, i.payout_status AS payment,
      i.net AS value, 0 AS event_id FROM base i WHERE i.verified
    UNION ALL
    SELECT i.*, c.payment_date::date, 'Invoice collection', 'Applied', l.applied_amount, l.id
      FROM base i JOIN payment_application_lines l ON l.invoice_id=i.id
      JOIN cash_applications c ON c.id=l.cash_application_id WHERE l.applied_amount>0`
      : `SELECT i.*, ${kind === "funded" ? "funded_on" : "issued"} AS date, NULL::text AS activity,
        NULL::text AS payment, NULL::numeric AS value, 0 AS event_id FROM base i
        WHERE ${kind === "funded" ? "verified" : "balance>0"}`;
  // Expose only report-specific metrics; a payment event is not invoice volume.
  const metrics =
    kind === "payments"
      ? `coalesce(sum(net) FILTER (WHERE event_id=0),0)::text AS net,
       coalesce(sum(value) FILTER (WHERE event_id<>0),0)::text AS collected`
      : kind === "funded"
        ? "sum(amount)::text AS amount, sum(net)::text AS net"
        : "sum(balance)::text AS balance, coalesce(sum(balance) FILTER (WHERE late>0),0)::text AS overdue";
  const projection = [...reports[kind].columns, "currency", "reference", "load"]
    .map((key) => `'${key}', ${["amount", "balance", "net", "value"].includes(key) ? `${key}::text` : key}`)
    .join(", ");
  const sql = `WITH scope AS (
    SELECT i.id,i.invoice_number AS invoice,i.carrier_invoice_number AS reference,i.load_number AS load,
      i.invoice_date::date AS issued, i.due_date::date AS due, i.amount, i.currency,i.status AS raw_status,
      i.broker_confirmation_status='disputed' AS disputed,
      (i.funded_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date AS funded_on,
      (p.advance_paid_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date AS paid_on,
      p.net_payout, initcap(replace(p.payment_status,'_',' ')) AS payout_status,
      (i.funded_at IS NOT NULL AND p.advance_paid_at IS NOT NULL AND p.advance_paid_by IS NOT NULL AND
        p.payment_status IN ('advance_paid','reserve_pending','reserve_released','complete')) AS verified
    FROM invoices i JOIN carrier_portal_users u ON u.id=$1 AND u.carrier_id=i.client_id
      AND u.status='active' AND u.client_email_verified_at IS NOT NULL
    LEFT JOIN payouts p ON p.invoice_id=i.id AND p.client_id=i.client_id
    WHERE i.client_id=$2 AND i.status NOT IN ('draft','rejected','cancelled','void')
      AND ($3::text='' OR strpos(lower(concat_ws(' ',i.invoice_number,i.carrier_invoice_number,i.load_number)),lower($3))>0)
  ), applied AS (
    SELECT l.invoice_id,sum(l.applied_amount + CASE WHEN l.variance_type='write_off' THEN abs(coalesce(l.variance,0)) ELSE 0 END) covered
    FROM scope s JOIN payment_application_lines l ON l.invoice_id=s.id GROUP BY l.invoice_id
  ), base AS (
    SELECT s.*, CASE WHEN verified THEN net_payout END AS net,
      CASE WHEN raw_status IN ('paid','settled') THEN 0 ELSE greatest(0,amount-coalesce(a.covered,0)) END AS balance,
      CASE WHEN disputed OR raw_status='disputed' THEN 'Disputed'
        WHEN raw_status IN ('paid','settled') THEN initcap(raw_status)
        WHEN verified THEN 'Funded' WHEN raw_status='funded' THEN 'Funding unverified'
        WHEN raw_status='docs_pending' THEN 'Documents pending' ELSE initcap(replace(raw_status,'_',' ')) END AS status,
      (now() AT TIME ZONE 'America/Denver')::date - due AS late
    FROM scope s LEFT JOIN applied a ON a.invoice_id=s.id
  ), events AS (${source}), dated AS (
    SELECT *, CASE WHEN late IS NULL THEN 6 WHEN late<=0 THEN 1 WHEN late<=30 THEN 2 WHEN late<=60 THEN 3 WHEN late<=90 THEN 4 ELSE 5 END AS bucket
    FROM events WHERE ($4::date IS NULL OR date >= $4) AND ($5::date IS NULL OR date <= $5)
  ), filtered AS (
    SELECT *, ($6::text[])[bucket] AS band FROM dated WHERE ($7::text IS NULL OR ($6::text[])[bucket]=$7)
  ), page AS (
    SELECT * FROM filtered ORDER BY ${order} LIMIT $8 OFFSET $9
  ) SELECT (now() AT TIME ZONE 'America/Denver')::date::text AS today,
    (SELECT count(*)::int FROM filtered) AS total,
    coalesce((SELECT json_agg(json_build_object(${projection}) ORDER BY ${order}) FROM page),'[]') AS rows,
    coalesce((SELECT json_agg(t) FROM (
      SELECT currency, ${metrics}
      FROM filtered GROUP BY currency ORDER BY currency) t),'[]') AS totals,
    coalesce((SELECT json_agg(g) FROM (SELECT currency,band,count(*)::int AS count,sum(balance)::text AS balance
      FROM (SELECT currency, balance, ($6::text[])[bucket] AS band FROM dated) bands WHERE $10::boolean GROUP BY currency,band ORDER BY currency) g),'[]') AS groups`;
  const result = await pool.query(sql, [
    user.id,
    user.carrierId,
    f.q,
    f.from ?? null,
    f.to ?? null,
    ageBands,
    f.band ?? null,
    f.format ? null : 15,
    f.format ? 0 : (f.page - 1) * 15,
    kind === "aging",
  ]);
  return result.rows[0];
}
