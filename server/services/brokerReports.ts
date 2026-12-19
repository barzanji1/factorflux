import { z } from "zod";
import { pool } from "../db";
import { type BrokerIdentity } from "./brokerPortalAuth";
import { definitions, kinds, brokerBands, type Result, type Column } from "../../shared/brokerReports";
const day = z
  .string()
  .date()
  .refine((d) => d >= "0001-01-01");
export const brokerFilters = z
  .object({
    kind: z.enum(kinds),
    q: z.string().trim().max(100).default(""),
    from: day.optional(),
    to: day.optional(),
    sort: z.string().min(1).optional(),
    direction: z.enum(["asc", "desc"]).optional(),
    page: z.coerce.number().int().min(1).max(10000000).default(1),
    band: z.string().optional(),
    format: z.enum(["csv", "pdf"]).optional(),
  })
  .strict()
  .refine(
    (f) =>
      (!f.from || !f.to || f.from <= f.to) &&
      (!f.sort || (definitions[f.kind].columns as readonly string[]).includes(f.sort)) &&
      (f.band === undefined || (f.kind === "aging" && brokerBands.includes(f.band))),
    "Invalid report filters",
  );
export type BrokerFilters = z.infer<typeof brokerFilters>;
const orderFields: Record<Column, string> = {
  invoice: "invoice",
  date: "date",
  carrier: "carrier",
  band: "bucket",
  age: "age",
  amount: "amount",
  status: "status",
  sent: "sent",
  confirmed: "confirmed",
  payment: "payment",
  issue: "issue",
  history: "history",
};
// Only expose public response milestones. Never return actors, staff notes, audit payloads or payment references.
const responses = (activity: boolean) => `LEFT JOIN LATERAL (
 SELECT min(e.created_at) FILTER(WHERE e.event='disputed') AS disputed_at,
 max(e.created_at) FILTER(WHERE e.event='confirmed') AS confirmed_at,
 string_agg(to_char(e.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver','YYYY-MM-DD')||' '||initcap(replace(e.event::text,'_',' ')), E'\\n' ORDER BY e.created_at,e.id) AS history
 FROM (
   SELECT id,created_at,event::text FROM broker_confirmation_events WHERE invoice_id=i.id AND event IN ('sent','reminder_sent','confirmed','disputed')
   ${
     activity
       ? `UNION ALL
     SELECT id,created_at,CASE WHEN payload_json->>'to'='docs_pending' THEN 'documents_pending' ELSE payload_json->>'to' END
     FROM event_ledger WHERE entity_type='invoice' AND entity_id=i.id AND event_type IN ('invoice_status_changed','status_changed','invoice.status_changed')
       AND payload_json->>'to' IN ('submitted','docs_pending','paid','settled')`
       : ""
   }
 ) e
) events ON true`;
const payments = `LEFT JOIN LATERAL (
 SELECT string_agg(to_char(c.payment_date,'YYYY-MM-DD')||' · '||i.currency||' '||l.applied_amount::text,E'\\n' ORDER BY c.payment_date DESC,l.id DESC) AS payment
 FROM payment_application_lines l JOIN cash_applications c ON c.id=l.cash_application_id
 WHERE l.invoice_id=i.id AND l.applied_amount>0
) cash ON true`;
const ticketIssues = `UNION ALL
 SELECT s.id,true,concat('Ticket #',s.id, CASE WHEN s.invoice_number IS NOT NULL THEN ' · '||s.invoice_number END),c.name,
 (r.raised AT TIME ZONE 'America/Denver')::date,NULL::int,NULL::numeric,NULL::varchar,
 CASE WHEN s.status='correction_requested' THEN 'Correction Requested' WHEN s.broker_approval_status='not_required' THEN 'Review not required' ELSE initcap(replace(s.broker_approval_status,'_',' ')) END,NULL::date,NULL::date,r.history,NULL::text,
 CASE WHEN r.adjustment THEN 'Adjustment requested' ELSE 'Correction requested' END
 FROM carrier_submissions s JOIN company b ON b.broker_id=s.broker_id LEFT JOIN clients c ON c.id=s.carrier_id
 LEFT JOIN LATERAL (
   SELECT min(created_at) FILTER(WHERE action IN ('broker_correction_requested','staff_correction_requested','correction_request_post_funding')) raised,
     bool_or(action='correction_request_post_funding') adjustment,
     string_agg(to_char(created_at AT TIME ZONE 'America/Denver','YYYY-MM-DD')||' '||initcap(replace(action,'_',' ')), E'\\n' ORDER BY created_at,id) history
   FROM submission_revisions WHERE submission_id=s.id AND action IN ('broker_correction_requested','staff_correction_requested','correction_request_post_funding','broker_approved','broker_rejected','carrier_resubmitted','broker_edited')
 ) r ON true
 WHERE s.status<>'draft' AND (s.broker_approval_status='correction_requested' OR s.status='correction_requested' OR r.raised IS NOT NULL)
 AND ($3='' OR strpos(lower(concat_ws(' ',s.invoice_number,s.load_number,c.name,'Ticket #'||s.id)),lower($3))>0)`;
const responseStatus = `CASE WHEN i.broker_confirmation_status='confirmed' THEN 'Confirmed' WHEN i.broker_confirmation_status='disputed' THEN 'Disputed' ELSE 'Pending' END`;
const metrics = {
  aging: ["status='Confirmed'", "status='Pending'"],
  pending: ["status='Awaiting acknowledgment'", "status='Documents pending'"],
  disputes: ["NOT ticket", "ticket"],
  activity: ["confirmed IS NOT NULL", "payment IS NOT NULL"],
};
export async function brokerReport(actor: BrokerIdentity, f: BrokerFilters): Promise<Result> {
  const { kind } = f;
  const sort = orderFields[(f.sort ?? (kind === "aging" ? "band" : "date")) as Column];
  const order = `${sort} ${(f.direction ?? (kind === "aging" ? "asc" : "desc")) === "asc" ? "ASC" : "DESC"} NULLS LAST,ticket,id DESC`;
  const date =
    kind === "activity"
      ? "(i.submitted_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date"
      : kind === "disputes"
        ? "(events.disputed_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date"
        : "i.invoice_date::date";
  const status =
    kind === "pending"
      ? `CASE WHEN i.status='docs_pending' THEN 'Documents pending' WHEN i.funded_at IS NULL THEN 'Awaiting verification' ELSE 'Awaiting acknowledgment' END`
      : responseStatus;
  const hasEvents = kind === "activity" || kind === "disputes";
  const cols = definitions[kind].columns
    .map((k) => `'${k}',${k === "amount" ? "amount::text" : k}`)
    .join(",");
  const sql = `WITH company AS (SELECT broker_id FROM broker_portal_users WHERE id=$1 AND broker_id=$2 AND NOT disabled AND verified_at IS NOT NULL),
 records AS (
 SELECT i.id,false AS ticket,i.invoice_number AS invoice,c.name AS carrier,${date} AS date,
 (now() AT TIME ZONE 'America/Denver')::date-i.invoice_date::date AS age,i.amount,i.currency,${status} AS status,
 (i.confirmation_sent_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date AS sent,
 ${hasEvents ? `(coalesce(events.confirmed_at,CASE WHEN i.broker_confirmation_status='confirmed' THEN i.broker_confirmed_at END) AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date` : "NULL::date"} AS confirmed,
 ${hasEvents ? "events.history" : "NULL::text"} AS history,${kind === "activity" ? "cash.payment" : "NULL::text"} AS payment,'Invoice dispute'::text AS issue
 FROM invoices i JOIN company b ON b.broker_id=i.broker_id JOIN clients c ON c.id=i.client_id
 ${hasEvents ? responses(kind === "activity") : ""} ${kind === "activity" ? payments : ""}
 WHERE ($3::text='' OR strpos(lower(concat_ws(' ',i.invoice_number,i.carrier_invoice_number,i.load_number,c.name)),lower($3))>0)
 ${kind === "pending" ? `AND i.broker_confirmation_status IN ('pending','sent') AND i.status NOT IN ('draft','rejected','cancelled','void')` : kind === "disputes" ? `AND (i.broker_confirmation_status='disputed' OR events.disputed_at IS NOT NULL)` : kind === "activity" ? `AND i.status<>'draft'` : ""}
 ${kind === "disputes" ? ticketIssues : ""}
 ), dated AS (SELECT *,CASE WHEN age IS NULL THEN 6 WHEN age<0 THEN 7 WHEN age=0 THEN 1 WHEN age<=30 THEN 2 WHEN age<=60 THEN 3 WHEN age<=90 THEN 4 ELSE 5 END AS bucket FROM records WHERE ($4::date IS NULL OR date>=$4) AND ($5::date IS NULL OR date<=$5)),
 filtered AS (SELECT *,($6::text[])[bucket] AS band FROM dated WHERE ($7::text IS NULL OR ($6::text[])[bucket]=$7)),
 page AS (SELECT * FROM filtered ORDER BY ${order} LIMIT $8 OFFSET $9)
 SELECT (now() AT TIME ZONE 'America/Denver')::date::text AS today,count(*)::int AS total,
 count(*) FILTER(WHERE ${metrics[kind][0]})::int AS first,count(*) FILTER(WHERE ${metrics[kind][1]})::int AS second,
 coalesce((SELECT json_agg(g) FROM (SELECT ($6::text[])[bucket] AS band,count(*)::int AS count FROM dated WHERE $10::boolean GROUP BY bucket) g),'[]') AS groups,
 coalesce((SELECT json_agg(json_build_object('id',id,'ticket',ticket,'currency',currency,${cols}) ORDER BY ${order}) FROM page),'[]') AS rows FROM filtered`;
  return (
    await pool.query(sql, [
      actor.id,
      actor.brokerId,
      f.q,
      f.from ?? null,
      f.to ?? null,
      brokerBands,
      f.band ?? null,
      f.format ? null : 15,
      f.format ? 0 : (f.page - 1) * 15,
      kind === "aging",
    ])
  ).rows[0];
}
