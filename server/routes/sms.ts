import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { smsEntity } from "../../shared/sms";
import { associateSms, inboundSms, listSms, prepareSms, queueSms, reviewSms, saveSmsConsent, smsActor, statusSms } from "../services/sms";
import { smsConfig, validTwilioSignature } from "../services/smsPolicy";

const positive = z.coerce.number().int().positive();
const page = z.coerce.number().int().min(1).max(100000).default(1);
const wrap = (fn: (req: any, res: any) => Promise<unknown>): RequestHandler => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try { await fn(req, res); } catch (error: any) {
    const status = error instanceof z.ZodError ? 400 : Number(error.status) || 500;
    res.status(status).json({ message: error instanceof z.ZodError ? error.issues[0]?.message : status < 500 ? error.message : error.status === 503 ? error.message : "SMS could not be saved or loaded. No successful delivery is implied." });
  }
};
// Deliberately exact: no broad unauthenticated /api/sms prefix.
export function isSmsWebhookPath(path: string) {
  return path === "/api/sms/webhooks/inbound" || /^\/api\/sms\/webhooks\/status\/[0-9a-f-]{36}$/.test(path);
}
export function registerSmsRoutes(app: Express, requireAuth: RequestHandler) {
  const actor = (req: any, type?: "carrier" | "broker") => smsActor(req.user.id, type);
  // Origin checks apply only to our cookie-authenticated staff mutations.
  // Signed provider callbacks are not cookie-authenticated.
  const sameOrigin: RequestHandler = (req, res, next) => {
    const site = req.get("sec-fetch-site");
    const origin = req.get("origin");
    if (site === "cross-site") return res.status(403).json({ message: "Cross-site SMS request rejected" });
    if (origin) {
      try {
        if (new URL(origin).host !== req.get("host")) return res.status(403).json({ message: "Cross-origin SMS request rejected" });
      } catch { return res.status(403).json({ message: "Invalid origin" }); }
    }
    next();
  };
  const secure = [requireAuth, sameOrigin];
  app.get("/api/sms/review", ...secure, wrap(async (req, res) => res.json(await reviewSms(await actor(req), page.parse(req.query.page)))));
  app.post("/api/sms/review/:messageId/associate", ...secure, wrap(async (req, res) => {
    const input = z.object({ entityType: smsEntity, entityId: positive, contactKey: z.string().max(80), note: z.string().trim().min(10).max(1000) }).strict().parse(req.body);
    res.json(await associateSms(await actor(req), z.string().uuid().parse(req.params.messageId), input));
  }));
  const base = "/api/sms/:entityType/:entityId";
  app.get(base, ...secure, wrap(async (req, res) => {
    const type = smsEntity.parse(req.params.entityType);
    res.json(await listSms(type, positive.parse(req.params.entityId), await actor(req, type), page.parse(req.query.page)));
  }));
  app.post(`${base}/consent`, ...secure, wrap(async (req, res) => {
    const type = smsEntity.parse(req.params.entityType);
    res.json(await saveSmsConsent(type, positive.parse(req.params.entityId), await actor(req, type), req.body));
  }));
  app.post(`${base}/prepare`, ...secure, wrap(async (req, res) => {
    const type = smsEntity.parse(req.params.entityType);
    res.json(await prepareSms(type, positive.parse(req.params.entityId), await actor(req, type), req.body));
  }));
  app.post(`${base}/send`, ...secure, wrap(async (req, res) => {
    const type = smsEntity.parse(req.params.entityType);
    const input = z.object({ confirmationToken: z.string().uuid(), idempotencyKey: z.string().uuid() }).strict().parse(req.body);
    res.status(202).json(await queueSms(type, positive.parse(req.params.entityId), await actor(req, type), input.confirmationToken, input.idempotencyKey));
  }));
  const signed: RequestHandler = (req, res, next) => {
    const config = smsConfig();
    const path = req.originalUrl.split("?")[0];
    if (!config.webhooksEnabled) return res.status(503).end();
    if (!req.is("application/x-www-form-urlencoded") || req.originalUrl !== path
      || !validTwilioSignature(config.authToken, `${config.callbackBase}${path}`, req.body || {}, req.get("x-twilio-signature") || "")) return res.status(403).end();
    const fields = req.body;
    if (fields.AccountSid !== config.accountSid || !/^SM[a-fA-F0-9]{32}$/.test(fields.MessageSid || "")
      || fields.MessagingServiceSid && fields.MessagingServiceSid !== config.messagingServiceSid) return res.status(403).end();
    if (path.endsWith("/inbound") && (fields.To !== config.from || !fields.From || typeof fields.Body !== "string" || fields.Body.length > 10000 || Number(fields.NumMedia || 0) !== 0)) return res.status(400).end();
    if (!path.endsWith("/inbound") && !["accepted", "queued", "sending", "sent", "delivered", "undelivered", "failed", "read", "canceled"].includes(fields.MessageStatus)) return res.status(400).end();
    next();
  };
  app.post("/api/sms/webhooks/inbound", signed, wrap(async (req, res) => {
    await inboundSms(req.body);
    res.type("text/xml").send('<?xml version="1.0" encoding="UTF-8"?><Response/>');
  }));
  app.post("/api/sms/webhooks/status/:messageId", signed, wrap(async (req, res) => {
    await statusSms(z.string().uuid().parse(req.params.messageId), req.body);
    res.status(204).end();
  }));
}
