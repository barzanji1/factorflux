import type { PoolClient } from "pg";
import { pool } from "../db";
import { clientTransaction } from "./clientApiCommon";
import { authorizedBinding } from "./clientApiAuth";
import { resolveStaffPermissions } from "./staff-permissions";
import { notificationRuntime } from "./unifiedNotifications";

// Explicit allowlist of customer-visible authoritative events. Internal audit
// payloads, notes, and financial amounts never become notification text.
export const businessNotificationSources = `
  SELECT 'ledger/'||e.id AS source_key,i.client_id AS carrier_id,i.broker_id,
    'invoice'::text AS kind,i.id AS record_id,i.assigned_to AS staff_owner,
    'Invoice status updated. Sign in to review any required action.'::text AS body,
    true AS to_customer,false AS to_staff,NULL::int AS submission_id,NULL::text AS existing_key,e.created_at
  FROM event_ledger e JOIN invoices i ON e.entity_type='invoice' AND e.entity_id=i.id
  WHERE e.event_type IN ('invoice_status_changed','document.created','receipt_issued','chargeback_applied','chargeback_scheduled',
    'broker_confirmation_sent','broker_confirmation_confirmed','broker_confirmation_disputed')
  UNION ALL
  SELECT 'ledger/'||e.id,i.client_id,NULL,'invoice',i.id,i.assigned_to,
    'Your payment status has changed. Sign in for verified payment details.',true,false,NULL,NULL,e.created_at
    FROM event_ledger e JOIN payouts p ON e.entity_type='payout' AND e.entity_id=p.id
    JOIN invoices i ON i.id=p.invoice_id WHERE e.event_type='payout_status_changed'
  UNION ALL
  SELECT 'ledger/'||e.id,e.entity_id,NULL,'fuel_advance',(e.payload_json->>'advanceId')::int,NULL,
    'Your fuel advance status has changed. Sign in to review it.',true,false,NULL,NULL,e.created_at
    FROM event_ledger e WHERE e.entity_type='carrier' AND e.event_type='fuel_advance_status_changed'
  UNION ALL
  SELECT 'ledger/'||e.id,s.carrier_id,NULL,'submission',s.id,NULL,
    'Your submission status has changed. Sign in to review any required action.',true,false,s.id,NULL,e.created_at
    FROM event_ledger e JOIN carrier_submissions s ON e.entity_type='submission' AND e.entity_id=s.id
    WHERE e.event_type='submission_status_changed'
  UNION ALL
  SELECT 'ledger/'||e.id,i.client_id,i.broker_id,'invoice',i.id,i.assigned_to,
    'A broker submitted a supporting document. Review it in the invoice workflow.',false,true,NULL,NULL,e.created_at
    FROM event_ledger e JOIN invoices i ON e.entity_type='invoice' AND e.entity_id=i.id
    WHERE e.event_type='broker_portal_document_uploaded'
  UNION ALL
  SELECT 'document-review/'||r.id,COALESCE(i.client_id,d.client_id),
    CASE WHEN d.uploaded_by_broker_portal_user_id IS NOT NULL THEN i.broker_id ELSE NULL END,
    'invoice',i.id,i.assigned_to,
    CASE WHEN r.review_status='confirmed' THEN 'A document was accepted. Sign in for details.'
      ELSE 'A document requires correction or resubmission. Sign in to review the request.' END,
    true,false,NULL,NULL,r.reviewed_at
    FROM doc_reviews r JOIN documents d ON d.id=r.document_id LEFT JOIN invoices i ON i.id=d.invoice_id
    WHERE r.review_status IN ('confirmed','rejected','unreadable') AND COALESCE(i.client_id,d.client_id) IS NOT NULL
  UNION ALL
  SELECT 'cash-application/'||l.id,i.client_id,i.broker_id,'invoice',i.id,i.assigned_to,
    'A payment application was recorded. Sign in to review the details.',true,false,NULL,NULL,l.created_at
    FROM payment_application_lines l JOIN cash_applications a ON a.id=l.cash_application_id
    JOIN invoices i ON i.id=l.invoice_id WHERE l.applied_amount>0 AND a.payment_date<=now()
  UNION ALL
  SELECT 'funding/'||e.id,s.carrier_id,s.broker_id,'submission',s.id,NULL,
    'Your submission funding status has changed. Sign in for details.',true,false,s.id,'funding/'||e.id,e.changed_at
    FROM client_funding_events e JOIN carrier_submissions s ON s.id=e.submission_id
  UNION ALL
  SELECT 'client-note/'||n.id,s.carrier_id,NULL,'submission',s.id,NULL,
    CASE WHEN n.sender_type='staff' THEN 'A new TPF message is available.' ELSE 'A customer message needs review.' END,
    n.sender_type='staff',n.sender_type='client',s.id,'note/'||n.id,n.created_at
    FROM client_submission_notes n JOIN carrier_submissions s ON s.id=n.submission_id
  UNION ALL
  SELECT 'submission/'||s.id,s.carrier_id,s.broker_id,'submission',s.id,NULL,
    'A customer invoice submission needs review.',false,true,s.id,NULL,s.submitted_at FROM carrier_submissions s
  UNION ALL
  SELECT 'submission-document/'||d.id,s.carrier_id,s.broker_id,'submission',s.id,NULL,
    'A customer document submission needs review.',false,true,s.id,NULL,d.uploaded_at
    FROM carrier_submission_documents d JOIN carrier_submissions s ON s.id=d.submission_id
  UNION ALL
  SELECT 'broker-note/'||n.id,i.client_id,i.broker_id,'invoice',i.id,i.assigned_to,
    CASE WHEN n.portal_user_id IS NULL THEN 'A new TPF message is available.' ELSE 'A broker response needs review.' END,
    n.portal_user_id IS NULL,n.portal_user_id IS NOT NULL,NULL,NULL,n.created_at
    FROM broker_portal_notes n JOIN invoices i ON i.id=n.invoice_id
  UNION ALL
  SELECT 'ticket/'||h.id,t.carrier_id,t.broker_id,'ticket',t.id,NULL,
    'A service ticket was submitted or updated. Sign in to review it.',
    true,true,NULL,NULL,h.created_at FROM service_ticket_status_history h JOIN service_tickets t ON t.id=h.ticket_id
`;

async function customers(tx: PoolClient, source: any) {
  const recipients = source.source_key.startsWith("broker-note/") ? [] : (await tx.query(`SELECT *, 'carrier' AS realm FROM carrier_portal_users
    WHERE carrier_id=$1 AND status='active' AND client_email_verified_at IS NOT NULL`, [source.carrier_id])).rows;
  for (const recipient of recipients) {
    if (!await authorizedBinding(recipient, tx)) continue;
    // Existing original-recipient messages retain their exact inbox identity.
    await tx.query(`INSERT INTO client_notifications(event_key,portal_user_id,carrier_id,submission_id,title,body,destination)
      VALUES($1,$2,$3,$4,'Trucking Pros Financial',$5,$6) ON CONFLICT(portal_user_id,event_key) DO NOTHING`,
    [source.existing_key || source.source_key, recipient.id, source.carrier_id, source.submission_id,
      // Carriers know these records as loads; broker and staff wording is unchanged.
      source.body.replace(/^Invoice status/, "Load status").replace("the invoice workflow", "your load"),
      source.submission_id ? `/portal/submissions/${source.submission_id}` : "/portal/notifications"]);
  }
  if (!source.broker_id || source.kind === "submission") return;
  await tx.query(`INSERT INTO client_notifications(event_key,broker_user_id,broker_id,title,body,destination)
    SELECT $1,u.id,$2,'Trucking Pros Financial',$3,$4 FROM broker_portal_users u JOIN brokers b ON b.id=u.broker_id
    WHERE u.broker_id=$2 AND NOT u.disabled AND u.verified_at IS NOT NULL
    AND b.status='active' AND (u.access_invited_at IS NOT NULL OR (lower(btrim(b.email))=u.email
      AND (SELECT count(*) FROM brokers WHERE lower(btrim(email))=u.email)=1))
    ON CONFLICT(broker_user_id,event_key) DO NOTHING`,
  [source.source_key, source.broker_id, source.body,
    source.kind === "invoice" ? `/broker/invoices/${source.record_id}` : "/broker/tickets"]);
}
async function staff(tx: PoolClient, source: any) {
  const company = (await tx.query("SELECT assigned_processor FROM clients WHERE id=$1", [source.carrier_id])).rows[0];
  const candidates = (await tx.query("SELECT id,role FROM users WHERE status='active' AND role IN ('admin','manager','employee')")).rows;
  for (const user of candidates) {
    const permissions = await resolveStaffPermissions(user, async id => {
      const rows = (await tx.query("SELECT permission,granted FROM user_permissions WHERE user_id=$1", [id])).rows;
      return rows.length ? rows.filter(row => row.granted).map(row => row.permission).concat(rows.every(row => !row.granted) ? ["__none__"] : []) : [];
    });
    if (!permissions.some(module => ["carriers", "invoices", "factoring"].includes(module))) continue;
    if (!["admin", "manager"].includes(user.role) && user.id !== (source.staff_owner || company?.assigned_processor)) continue;
    await tx.query(`INSERT INTO notifications(user_id,title,message,type,entity_type,entity_id,action_url,metadata)
      VALUES($1,'Customer action requires review',$2,'info',$3,$4,$5,$6)`,
    [user.id, source.body, source.kind === "submission" ? "carrier_submission" : source.kind === "ticket" ? "carrier" : "invoice",
      source.kind === "ticket" ? source.carrier_id : source.record_id,
      source.kind === "submission" ? `/portal-submissions?submission=${source.record_id}` : source.kind === "ticket" ? "/service-tickets" : `/invoices/${source.record_id}`,
      JSON.stringify({ sourceEvent: source.source_key })]);
  }
}

/** Runs outside financial transactions, in the existing worker. One failed
 * projection rolls back its receipt and retries, without altering business data.
 */
export async function projectBusinessNotifications() {
  if (!notificationRuntime().enabled) return false;
  return clientTransaction(async tx => {
    const sources = (await tx.query(`SELECT s.* FROM (${businessNotificationSources}) s
      WHERE NOT EXISTS(SELECT 1 FROM notification_projection_receipts r WHERE r.source_key='business/'||s.source_key)
      ORDER BY created_at,source_key LIMIT 50`)).rows;
    for (const source of sources) {
      const receipt = await tx.query("INSERT INTO notification_projection_receipts(source_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING source_key", [`business/${source.source_key}`]);
      if (!receipt.rowCount) continue;
      if (source.to_customer) await customers(tx, source);
      if (source.to_staff) await staff(tx, source);
    }
    return sources.length > 0;
  });
}

// Used only by explicit migration/verification tooling, never at server startup.
export async function markHistoricalBusinessNotifications() {
  await pool.query(`INSERT INTO notification_projection_receipts(source_key)
    SELECT 'business/'||source_key FROM (${businessNotificationSources}) s ON CONFLICT DO NOTHING`);
}
