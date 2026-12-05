import { z } from "zod";
import { normalizeSmsPhone } from "./sms";

export const SMS_DISCLOSURE_VERSION = "tpf-account-sms-2026-12-05";
export const SMS_DISCLOSURE = "I agree to receive account-related text messages from Trucking Pros Financial, including funding updates, invoice status notifications, documentation requests, and customer support communications. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for assistance. Consent is not required to receive services.";
export const customerSmsInput = z.object({
  phone: z.string().trim().max(40).default(""),
  consent: z.boolean().default(false),
  // Old clients must still be able to withdraw; only a positive opt-in requires
  // review of the current disclosure.
  disclosureVersion: z.string().trim().max(100).optional(),
}).strict().superRefine((value, ctx) => {
  if ((value.phone && !normalizeSmsPhone(value.phone)) || (value.consent && !normalizeSmsPhone(value.phone))) ctx.addIssue({ code: "custom", path: ["phone"], message: "Enter a valid mobile number with country code." });
  if (value.consent && value.disclosureVersion !== SMS_DISCLOSURE_VERSION) ctx.addIssue({ code: "custom", path: ["disclosureVersion"], message: "Review the current SMS disclosure before opting in." });
});
export type CustomerSmsInput = z.infer<typeof customerSmsInput>;
