import { z } from "zod";

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const digits = (label: string) => z.string().trim().max(20).default("")
  .transform(value => value.replace(/^(MC|USDOT|DOT)[\s#-]*/i, ""))
  .refine(value => /^\d{0,10}$/.test(value), `Enter the ${label} number using digits only.`);

/** The two programs an applicant can ask for and a reviewer can assign. */
export const applicationLoadType = z.enum(["otr_load", "dump_truck_ticket"]);

/** Deliberately no tax ID, banking or identity-document fields. */
const shared = {
  companyName: text(2, 200),
  contactName: text(2, 150),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  phone: text(10, 40).refine(value => /^[\d\s().+-]+$/.test(value) && value.replace(/\D/g, "").length >= 10, "Enter a valid phone number."),
  address: text(3, 200),
  city: text(2, 100),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use the two-letter state code."),
  zipCode: z.string().trim().regex(/^[A-Za-z0-9 -]{5,10}$/, "Enter a valid ZIP or postal code."),
  mcNumber: digits("MC"),
  dotNumber: digits("DOT"),
  comments: z.string().trim().max(1000).default(""),
  // Honeypot: people never see this field.
  faxExtension: z.string().max(200).default(""),
};

export const accessApplicationInput = z.discriminatedUnion("role", [
  z.object({ role: z.literal("carrier"), ...shared, fleetSize: z.coerce.number().int().min(1).max(100000),
    // Installed apps released before this field send only the standard carrier form.
    requestedLoadType: applicationLoadType.default("otr_load") }).strict(),
  z.object({ role: z.literal("broker"), ...shared, website: z.string().trim().max(200).default("")
    .refine(value => !value || /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(value), "Enter a valid website.") }).strict(),
]).superRefine((value, ctx) => {
  if (value.role === "broker" && !value.mcNumber) ctx.addIssue({ code: "custom", path: ["mcNumber"], message: "Enter your broker MC number." });
  if (value.role === "carrier" && !value.mcNumber && !value.dotNumber) ctx.addIssue({ code: "custom", path: ["mcNumber"], message: "Enter an MC or DOT number." });
});

export const accessDecision = z.object({
  companyId: z.number().int().positive().optional(),
  createCompany: z.boolean().default(false),
  loadType: applicationLoadType.optional(),
  verified: z.literal(true),
  note: z.string().trim().max(1000).default(""),
}).strict().refine(value => Boolean(value.companyId) !== value.createCompany, "Choose one company option.");
