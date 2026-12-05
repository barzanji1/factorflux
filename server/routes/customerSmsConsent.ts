import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { getCustomerSmsConsent, updateCustomerSmsConsent, type SmsCustomer } from "../services/customerSmsConsent";
import { pool } from "../db";
import { accessOrigin } from "../services/accessSession";

// Mounted only behind the existing carrier/broker authentication guards.
export function customerSmsPreferenceHandlers(identity: (req: any) => SmsCustomer | Promise<SmsCustomer>) {
  const handle = (write: boolean): RequestHandler => async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const actor = await identity(req);
      res.json(write ? await updateCustomerSmsConsent(actor, req.body) : await getCustomerSmsConsent(actor));
    } catch (error: any) {
      const status = error instanceof z.ZodError ? 400 : [400, 403, 409].includes(error.status) ? error.status : 503;
      res.status(status).json({ message: error instanceof z.ZodError ? error.issues[0]?.message : status === 503 ? "SMS preferences could not be saved or loaded. Please retry; no SMS was sent." : error.message });
    }
  };
  return { get: handle(false), post: handle(true) };
}

// Preserve access for pre-invitation carrier accounts through their existing
// active/version-checked portal guard, without weakening modern verification.
export function registerLegacyCustomerSmsPreferences(app: Express, guard: RequestHandler) {
  const handlers = customerSmsPreferenceHandlers(async req => {
    const row = (await pool.query("SELECT id,carrier_id FROM carrier_portal_users WHERE id=$1 AND status='active'", [req.portalUser.id])).rows[0];
    if (!row?.carrier_id) throw Object.assign(new Error("A linked carrier account is required for SMS preferences."), { status: 403 });
    return { id: row.id, role: "carrier", companyId: row.carrier_id };
  });
  app.get("/api/portal/sms-preferences", guard, handlers.get);
  app.post("/api/portal/sms-preferences", guard, accessOrigin, handlers.post);
}
