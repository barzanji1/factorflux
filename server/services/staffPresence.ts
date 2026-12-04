import type { Pool } from "pg";
import { pool } from "../db";
import {
  STAFF_PRESENCE_ROLES, STAFF_PRESENCE_TIMEOUT_MS,
  type StaffPresenceDirectory,
} from "@shared/staff-presence";

/** Only authentication code calls this; timestamps never come from a client. */
export function markStaffSessionOnline(session: object, now = Date.now()) {
  Object.assign(session, { staffPresence: { lastSeenAt: now } });
}

export function createStaffPresenceService(database: Pick<Pool, "query"> = pool, clock = Date.now) {
  return {
    async heartbeat(sessionId: string, userId: string) {
      const now = clock();
      // UPDATE, never UPSERT: an in-flight heartbeat cannot recreate a session
      // that logout destroyed. Unrelated session fields remain untouched.
      const result = await database.query(
        `UPDATE sessions
         SET sess = jsonb_set(sess, '{staffPresence}',
           jsonb_build_object('lastSeenAt', $3::bigint), true)
         WHERE sid = $1 AND sess #>> '{user,id}' = $2 AND expire > $4
         RETURNING sid`,
        [sessionId, userId, now, new Date(now)],
      );
      return result.rows.length > 0;
    },
    async directory(): Promise<StaffPresenceDirectory> {
      const now = clock();
      // One set-based read across valid sessions, including multiple devices.
      // JSON type/range checks fail closed on malformed or future timestamps.
      const { rows } = await database.query(
        `SELECT u.id, u.status, seen.last_seen
         FROM users u
         LEFT JOIN (
           SELECT sess #>> '{user,id}' AS user_id,
             max(CASE WHEN jsonb_typeof(sess #> '{staffPresence,lastSeenAt}') = 'number'
               THEN CASE WHEN (sess #>> '{staffPresence,lastSeenAt}')::numeric BETWEEN 0 AND $2::numeric
                 THEN (sess #>> '{staffPresence,lastSeenAt}')::numeric END END) AS last_seen
           FROM sessions WHERE expire > $1 AND sess ? 'staffPresence'
           GROUP BY sess #>> '{user,id}'
         ) seen ON seen.user_id = u.id
         WHERE u.role = ANY($3::text[]) AND u.is_test_account IS NOT TRUE`,
        [new Date(now), now, [...STAFF_PRESENCE_ROLES]],
      );
      return {
        serverTime: now,
        timeoutMs: STAFF_PRESENCE_TIMEOUT_MS,
        agents: rows.map(row => {
          const seen = row.last_seen == null ? null : Number(row.last_seen);
          const lastSeenAt = row.status === "active" && seen !== null && Number.isFinite(seen) ? seen : null;
          return {
            userId: String(row.id), lastSeenAt,
            online: lastSeenAt !== null && now - lastSeenAt < STAFF_PRESENCE_TIMEOUT_MS,
          };
        }),
      };
    },
  };
}
