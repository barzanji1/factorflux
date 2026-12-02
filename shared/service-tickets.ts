import { z } from "zod";

export const SERVICE_TICKET_STATUSES = ["pending_broker", "approved", "edited", "rejected", "processing", "paid"] as const;
const amount = z.coerce.number().finite().positive().max(999999.99).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 0.00001, "Use at most two decimal places");
export const serviceTicketInput = z.object({
  brokerId: z.coerce.number().int().positive(),
  ticketNumber: z.string().trim().min(1).max(100),
  dateOfService: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Invalid service date"),
  hours: amount, rate: amount,
});
export const ticketDecision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("reject"), note: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("edit"), hours: amount, rate: amount,
    fuelSurcharge: z.coerce.number().finite().min(0).max(999999.99).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 0.00001),
    note: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("process") }),
  z.object({ action: z.literal("paid"), invoiceId: z.coerce.number().int().positive() }),
]);

/** Exact decimal multiplication and half-up rounding to cents. */
export function ticketTotal(hours: number | string, rate: number | string, fuel: number | string = 0): string {
  const scaled = (v: number | string) => BigInt(Math.round(Number(v) * 100));
  const cents = (scaled(hours) * scaled(rate) + 50n) / 100n + scaled(fuel);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}
export interface ServiceTicket {
  id: number; ticket_number: string; carrier_id: number; broker_id: number; carrier_name: string; broker_name: string;
  date_of_service: string; hours: string; rate: string; fuel_surcharge: string; total: string;
  original_hours: string; original_rate: string; original_total: string;
  status: typeof SERVICE_TICKET_STATUSES[number]; edit_note: string | null; rejection_note: string | null;
  funding_invoice_id: number | null; created_at: string; updated_at: string;
  history?: Array<{ id: number; old_status: string | null; new_status: string; changed_by_user_id: string; changed_by_role: string; note: string | null; snapshot: Record<string, unknown>; created_at: string }>;
}
