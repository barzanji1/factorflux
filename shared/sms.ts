import { z } from "zod";

export const smsEntity = z.enum(["carrier", "broker"]);
export type SmsEntity = z.infer<typeof smsEntity>;
export const smsBody = z.string().trim().min(1).max(1200);
export const smsDraft = z.object({
  contactKey: z.string().min(1).max(80),
  body: smsBody,
  template: z.string().max(60).default("general"),
  payoutId: z.number().int().positive().optional(),
}).strict();
export function normalizeSmsPhone(input: string): string | null {
  const trimmed = input.trim();
  if (/[a-z#;,]/i.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (trimmed.startsWith("+") && /^[1-9]\d{7,14}$/.test(digits)) return `+${digits}`;
  return null;
}
const gsm = new Set(Array.from("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"));
const extended = new Set(Array.from("^{}\\[~]|€\f"));
export function smsSegments(body: string) {
  let units = 0;
  let unicode = false;
  for (const ch of body) {
    if (gsm.has(ch)) units++;
    else if (extended.has(ch)) units += 2;
    else { unicode = true; break; }
  }
  if (unicode) units = body.length; // UTF-16 code units, including surrogate pairs.
  const single = unicode ? 70 : 160;
  const concatenated = unicode ? 67 : 153;
  return { encoding: unicode ? "UCS-2" : "GSM-7", units, segments: units ? units <= single ? 1 : Math.ceil(units / concatenated) : 0 };
}
export const smsTemplates = [
  { id: "missing_bol", name: "Missing BOL", body: "TPF: Please submit the missing bill of lading through your secure portal. Reply STOP to opt out." },
  { id: "missing_rate_confirmation", name: "Missing rate confirmation", body: "TPF: Please submit the missing rate confirmation through your secure portal. Reply STOP to opt out." },
  { id: "funding_paused", name: "Funding paused", body: "TPF: Please contact your representative to review an outstanding funding requirement. Reply STOP to opt out." },
  { id: "funding_completed", name: "Funding completed", body: "TPF: Funding is complete for invoice {{invoiceNumber}}. Sign in to your secure portal for details. Reply STOP to opt out." },
  { id: "document_resubmission", name: "Document resubmission", body: "TPF: Please resubmit the requested document through your secure portal. Contact your representative for details. Reply STOP to opt out." },
  { id: "invoice_verification", name: "Invoice verification", body: "TPF: Please contact your representative regarding invoice verification. Reply STOP to opt out." },
  { id: "payment_reminder", name: "Payment reminder", body: "", disabled: true, reason: "Disabled pending Twilio approval of factoring and financial messaging use cases." },
  { id: "general", name: "General communication", body: "TPF: Please contact your representative regarding your account. Reply STOP to opt out." },
] as const;
export function smsKeyword(body: string) {
  const word = body.trim().toUpperCase();
  if (["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"].includes(word)) return "stop";
  if (["HELP", "INFO"].includes(word)) return "help";
  if (["START", "YES", "UNSTOP"].includes(word)) return "start";
  return "message";
}
const statusRank: Record<string, number> = { queued: 0, acceptance_unknown: 1, sending: 1, accepted: 2, sent: 3, failed: 4, undelivered: 4, delivered: 5 };
export function mergeSmsStatus(current: string, incoming: string) {
  return incoming in statusRank && (statusRank[incoming] > (statusRank[current] ?? -1)) ? incoming : current;
}
