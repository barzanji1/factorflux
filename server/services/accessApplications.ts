import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { ROLE_DEFAULT_PERMISSIONS } from "../../shared/schema";
import { accessApplicationInput, accessDecision } from "../../shared/access-applications";
import { AccessError, credentialRealms, externalAccess, tokenHash, type AccessRole } from "./externalAccess";

const PENDING_LIMIT = 1000;
const PAGE_SIZE = 15;
const table = (role: AccessRole) => role === "carrier" ? "clients" : "brokers";
const nameKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export function createAccessApplications(access: Pick<typeof externalAccess, "issue"> = externalAccess) {
  /** Always answers the same way, so it cannot be used to discover accounts. */
  async function submit(input: unknown) {
    const value = accessApplicationInput.parse(input);
    const reference = randomBytes(18).toString("base64url");
    const receipt = { reference, message: "Trucking Pros Financial will review it. Approved applicants receive an email invitation." };
    if (value.faxExtension) return receipt;
    const open = (await pool.query("SELECT count(*)::int AS n FROM access_applications WHERE status='pending'")).rows[0].n;
    if (open >= PENDING_LIMIT) throw new AccessError(503, "Applications are temporarily unavailable. Please contact Trucking Pros Financial.");
    // A repeat while one is pending is silently ignored by the partial index.
    // One statement: the application and its staff alerts commit together, and a
    // repeat costs the same single round trip. Alerts carry no applicant data.
    const managerDefaults: readonly string[] = ROLE_DEFAULT_PERMISSIONS.manager ?? [];
    await pool.query(`WITH application AS (INSERT INTO access_applications(role,reference_hash,company_name,contact_name,email,phone,mc_number,dot_number,
        address,city,state,zip_code,fleet_size,website,comments,requested_load_type)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$18)
      ON CONFLICT (role,email) WHERE status='pending' DO NOTHING RETURNING id,role)
      INSERT INTO notifications(user_id,title,message,type,entity_type,entity_id,action_url)
      SELECT u.id, 'New ' || a.role || ' access application',
        'A ' || a.role || ' applied for portal access. Review it in Portal Submissions.',
        'info', 'access_application', a.id, '/portal-submissions?tab=applications&application=' || a.id
      FROM application a JOIN users u ON u.status='active' AND (u.role='admin' OR (u.role='manager' AND
        CASE WHEN EXISTS(SELECT 1 FROM user_permissions p WHERE p.user_id=u.id)
          THEN EXISTS(SELECT 1 FROM user_permissions p WHERE p.user_id=u.id AND p.granted AND p.permission=a.role || 's')
          ELSE CASE a.role WHEN 'carrier' THEN $16::boolean ELSE $17::boolean END END))`,
    [value.role, tokenHash(reference), value.companyName, value.contactName, value.email, value.phone, value.mcNumber, value.dotNumber,
      value.address, value.city, value.state, value.zipCode, value.role === "carrier" ? value.fleetSize : null,
      value.role === "broker" ? value.website || null : null, value.comments || null,
      managerDefaults.includes("carriers"), managerDefaults.includes("brokers"),
      value.role === "carrier" ? value.requestedLoadType : null]);
    return receipt;
  }

  /** Public status: only a decision, never notes, matches or reviewer. */
  async function status(reference: string, email: string) {
    const row = (await pool.query("SELECT status FROM access_applications WHERE reference_hash=$1 AND email=$2",
      [tokenHash(reference), email.trim().toLowerCase()])).rows[0];
    // "Unknown" and "pending" read the same, so ignored duplicates reveal nothing.
    if (row?.status === "approved") return { status: "approved", message: "Approved. Check your email for your invitation." };
    if (row?.status === "declined") return { status: "declined", message: "We are unable to approve this application. Contact Trucking Pros Financial with questions." };
    return { status: "open", message: "No decision is available yet. Check again later." };
  }

  const select = `SELECT a.id,a.role,a.status,a.company_name AS "companyName",a.contact_name AS "contactName",a.email,a.phone,
    a.mc_number AS "mcNumber",a.dot_number AS "dotNumber",a.address,a.city,a.state,a.zip_code AS "zipCode",a.fleet_size AS "fleetSize",
    a.website,a.comments,a.requested_load_type AS "requestedLoadType",a.created_at AS "createdAt",a.reviewed_at AS "reviewedAt",a.review_note AS "reviewNote",
    coalesce(a.carrier_id,a.broker_id) AS "companyId",
    nullif(trim(concat_ws(' ',u.first_name,u.last_name)),'') AS "reviewedBy",
    i.delivery_status AS "deliveryStatus",i.redeemed_at AS "activatedAt"
    FROM access_applications a LEFT JOIN users u ON u.id=a.reviewed_by
    LEFT JOIN external_access_invitations i ON i.id=a.invitation_id`;

  async function list(roles: AccessRole[], state: string, page: number) {
    const [items, total] = await Promise.all([
      pool.query(`${select} WHERE a.role=ANY($1) AND a.status=$2 ORDER BY a.id DESC LIMIT ${PAGE_SIZE} OFFSET $3`, [roles, state, (page - 1) * PAGE_SIZE]),
      pool.query("SELECT count(*)::int AS n FROM access_applications WHERE role=ANY($1) AND status=$2", [roles, state]),
    ]);
    return { items: items.rows, total: total.rows[0].n, page, pageSize: PAGE_SIZE };
  }

  async function matches(row: any, db: Pick<PoolClient, "query"> = pool) {
    const role = row.role as AccessRole;
    return (await db.query(`SELECT id,name,mc_number AS "mcNumber",dot_number AS "dotNumber",status,
        array_remove(ARRAY[
          CASE WHEN $1<>'' AND regexp_replace(coalesce(mc_number,''),'\\D','','g')=$1 THEN 'MC number' END,
          CASE WHEN $2<>'' AND regexp_replace(coalesce(dot_number,''),'\\D','','g')=$2 THEN 'DOT number' END,
          CASE WHEN $3<>'' AND regexp_replace(lower(name),'[^a-z0-9]','','g')=$3 THEN 'name' END,
          CASE WHEN lower(btrim(coalesce(email,'')))=$4 THEN 'email' END], NULL) AS "matchedOn"
      FROM ${table(role)}
      WHERE ($1<>'' AND regexp_replace(coalesce(mc_number,''),'\\D','','g')=$1)
        OR ($2<>'' AND regexp_replace(coalesce(dot_number,''),'\\D','','g')=$2)
        OR ($3<>'' AND regexp_replace(lower(name),'[^a-z0-9]','','g')=$3)
        OR lower(btrim(coalesce(email,'')))=$4
      ORDER BY id LIMIT 15`, [row.mcNumber, row.dotNumber, nameKey(row.companyName), row.email])).rows;
  }

  /** Fills an empty classification; changing an existing one stays on the carrier profile. */
  async function classify(tx: Pick<PoolClient, "query">, companyId: number, loadType: string) {
    const company = (await tx.query("SELECT cargo_type FROM clients WHERE id=$1 FOR UPDATE", [companyId])).rows[0];
    if (!company || company.cargo_type === loadType) return;
    const viaCategory = await tx.query(`SELECT 1 FROM carrier_category_assignments a JOIN carrier_categories k ON k.id=a.category_id
      WHERE a.client_id=$1 AND k.active AND k.cargo_type=$2`, [companyId, loadType]);
    if (viaCategory.rows.length) return;
    if (company.cargo_type) throw new AccessError(409,
      "This company already has a different load type. Choose that type, or change it on the carrier profile first.");
    await tx.query("UPDATE clients SET cargo_type=$2 WHERE id=$1", [companyId, loadType]);
  }

  async function find(id: number, roles: AccessRole[]) {
    const row = (await pool.query(`${select} WHERE a.id=$1 AND a.role=ANY($2)`, [id, roles])).rows[0];
    if (!row) throw new AccessError(404, "Application not found.");
    return row;
  }

  async function detail(id: number, roles: AccessRole[]) {
    const application = await find(id, roles);
    const warnings: string[] = [];
    if (application.status === "pending") {
      const realms = await credentialRealms(application.email);
      if (realms.length) warnings.push(`This email already has a ${realms.map(r => r.role).join(" and ")} account.`);
      const others = (await pool.query(`SELECT count(*)::int AS n FROM access_applications
        WHERE id<>$1 AND status='pending' AND (email=$2 OR ($3<>'' AND mc_number=$3))`, [id, application.email, application.mcNumber])).rows[0].n;
      if (others) warnings.push(`${others} other pending application(s) use this email or MC number.`);
    }
    return { application, warnings, matches: application.status === "pending" ? await matches(application) : [] };
  }

  async function approve(id: number, input: unknown, staffId: string, roles: AccessRole[]) {
    const decision = accessDecision.parse(input);
    const application = await find(id, roles);
    const role = application.role as AccessRole;
    const loadType = role === "carrier" ? decision.loadType : undefined;
    if (role === "carrier" && !loadType) throw new AccessError(400, "Choose the carrier's load type.");
    const result = await access.issue(role, async tx => {
      const locked = (await tx.query("SELECT status FROM access_applications WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (locked?.status !== "pending") throw new AccessError(409, "This application has already been reviewed.");
      if (decision.companyId) {
        const company = (await tx.query(`SELECT mc_number,dot_number FROM ${table(role)} WHERE id=$1 FOR SHARE`, [decision.companyId])).rows[0];
        for (const [label, applied, saved] of [["MC", application.mcNumber, company?.mc_number], ["DOT", application.dotNumber, company?.dot_number]]) {
          const onFile = String(saved ?? "").replace(/\D/g, "");
          if (applied && onFile && applied !== onFile)
            throw new AccessError(409, `The selected company's ${label} number does not match the application.`);
        }
        if (loadType) await classify(tx, decision.companyId, loadType);
        return decision.companyId;
      }
      // Serialize creations so two approvals cannot make the same company twice.
      await tx.query("SELECT pg_advisory_xact_lock(747338,1)");
      if ((await matches(application, tx)).some((m: any) => m.matchedOn.some((key: string) => key !== "email")))
        throw new AccessError(409, "A matching company already exists. Link the application to it instead.");
      const a = application;
      const created = role === "carrier"
        ? await tx.query(`INSERT INTO clients(name,contact_person,email,phone,mc_number,dot_number,address,city,state,zip_code,source,cargo_type)
            VALUES($1,$2,$3,$4,nullif($5,''),nullif($6,''),$7,$8,$9,$10,'access_application',$11) RETURNING id`,
          [a.companyName, a.contactName, a.email, a.phone, a.mcNumber, a.dotNumber, a.address, a.city, a.state, a.zipCode, loadType])
        : await tx.query(`INSERT INTO brokers(name,contact_person,email,phone,mc_number,dot_number,address,city,state,zip_code,website,source)
            VALUES($1,$2,$3,$4,nullif($5,''),nullif($6,''),$7,$8,$9,$10,$11,'access_application') RETURNING id`,
          [a.companyName, a.contactName, a.email, a.phone, a.mcNumber, a.dotNumber, a.address, a.city, a.state, a.zipCode, a.website]);
      return created.rows[0].id;
    }, application.email, staffId, async (tx, invitationId, companyId) => {
      await tx.query(`UPDATE access_applications SET status='approved',reviewed_at=now(),reviewed_by=$2,review_note=nullif($3,''),
        ${role === "carrier" ? "carrier_id" : "broker_id"}=$4,invitation_id=$5 WHERE id=$1`, [id, staffId, decision.note, companyId, invitationId]);
    });
    return { application: await find(id, roles), deliverySent: result.deliverySent, deliveryNotice: result.deliveryNotice };
  }

  async function decline(id: number, note: string, staffId: string, roles: AccessRole[]) {
    await find(id, roles);
    const changed = await pool.query(`UPDATE access_applications SET status='declined',reviewed_at=now(),reviewed_by=$2,review_note=nullif($3,'')
      WHERE id=$1 AND status='pending'`, [id, staffId, note]);
    if (!changed.rowCount) throw new AccessError(409, "This application has already been reviewed.");
    return { application: await find(id, roles) };
  }

  return { submit, status, list, detail, approve, decline };
}
