import { pool } from "../db";
import type { ClientIdentity } from "./clientApiAuth";
import { ClientApiError, clientPage } from "./clientApiCommon";

export async function clientProfile(user: ClientIdentity) {
  const row = (await pool.query(`SELECT u.id,u.carrier_id AS "carrierId",
    c.name AS "companyName",COALESCE(u.client_contact_name,c.contact_person) AS "contactName",
    u.email,COALESCE(u.phone,c.phone) AS phone,c.mc_number AS "mcNumber"
    FROM carrier_portal_users u JOIN clients c ON c.id=u.carrier_id
    WHERE u.id=$1 AND u.carrier_id=$2`, [user.id, user.carrierId])).rows[0];
  if (!row) throw new ClientApiError(404, "Carrier profile not found.");
  return row;
}

export async function clientNotificationPage(user: ClientIdentity, pageValue: unknown) {
  const page = clientPage(pageValue);
  const [items, counts] = await Promise.all([
    pool.query(`SELECT n.id,n.submission_id AS "submissionId",n.title,n.body,
      n.created_at AS "createdAt",n.read_at AS "readAt"
      FROM client_notifications n JOIN carrier_submissions s ON s.id=n.submission_id
      WHERE n.portal_user_id=$1 AND n.carrier_id=$2 AND s.portal_user_id=$1 AND s.carrier_id=$2
      ORDER BY n.id DESC LIMIT 15 OFFSET $3`, [user.id, user.carrierId, page.offset]),
    pool.query(`SELECT count(*)::int AS total,count(*) FILTER (WHERE n.read_at IS NULL)::int AS unread
      FROM client_notifications n JOIN carrier_submissions s ON s.id=n.submission_id
      WHERE n.portal_user_id=$1 AND n.carrier_id=$2 AND s.portal_user_id=$1 AND s.carrier_id=$2`,
    [user.id, user.carrierId]),
  ]);
  return { items: items.rows, total: counts.rows[0].total, unreadCount: counts.rows[0].unread, page: page.page, pageSize: 15 };
}

export async function readClientNotification(user: ClientIdentity, id: number) {
  const row = (await pool.query(`UPDATE client_notifications n SET read_at=COALESCE(n.read_at,now())
    FROM carrier_submissions s WHERE n.id=$1 AND n.portal_user_id=$2 AND n.carrier_id=$3
      AND s.id=n.submission_id AND s.portal_user_id=$2 AND s.carrier_id=$3
    RETURNING n.id,n.submission_id AS "submissionId",n.read_at AS "readAt"`, [id, user.id, user.carrierId])).rows[0];
  if (!row) throw new ClientApiError(404, "Notification not found.");
  return row;
}
