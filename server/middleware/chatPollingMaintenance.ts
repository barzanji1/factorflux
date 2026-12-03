import type { RequestHandler } from "express";

/** Server-side maintenance only; never serves cached or fabricated chat data. */
export const chatPollingMaintenance: RequestHandler = (req, res, next) => {
  if (process.env.CHAT_POLLING_PAUSED !== "1" || req.method !== "GET"
    || !/^\/(?:channels(?:\/\d+\/messages)?|unread-count)\/?$/.test(req.path)) return next();
  res.setHeader("Retry-After", "30");
  res.setHeader("Cache-Control", "no-store");
  return res.status(503).json({ message: "Chat polling is temporarily paused for database maintenance." });
};
