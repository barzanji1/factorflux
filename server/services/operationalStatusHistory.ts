import { eq } from "drizzle-orm";
import { db } from "../db";
import { carrierSubmissions, eventLedger, fuelAdvances } from "../../shared/schema";

/** Fill missing canonical history, not a notification dependency. No provider,
 * recipient enumeration, notification row, or queue write occurs here.
 */
export async function saveFuelAdvanceHistory(id: number | null, data: any, actorId: string) {
  return db.transaction(async tx => {
    const previous = id ? (await tx.select().from(fuelAdvances).where(eq(fuelAdvances.id, id)).for("update"))[0] : null;
    const [row] = id
      ? await tx.update(fuelAdvances).set(data).where(eq(fuelAdvances.id, id)).returning()
      : await tx.insert(fuelAdvances).values(data).returning();
    if (row?.carrierId && (!previous || previous.status !== row.status || previous.paid !== row.paid || previous.deliveryVerified !== row.deliveryVerified)) {
      await tx.insert(eventLedger).values({
        entityType: "carrier", entityId: row.carrierId, eventType: "fuel_advance_status_changed",
        actorType: "user", actorId,
        payloadJson: { advanceId: row.id, from: previous?.status ?? null, to: row.status, paid: row.paid, deliveryVerified: row.deliveryVerified },
      });
    }
    return row;
  });
}
export async function saveSubmissionStatusHistory(id: number, data: any, actorId: string) {
  return db.transaction(async tx => {
    const [previous] = await tx.select().from(carrierSubmissions).where(eq(carrierSubmissions.id, id)).for("update");
    if (!previous) return undefined;
    const [row] = await tx.update(carrierSubmissions).set(data).where(eq(carrierSubmissions.id, id)).returning();
    if (row.status !== previous.status) await tx.insert(eventLedger).values({
      entityType: "submission", entityId: id, eventType: "submission_status_changed",
      actorType: "user", actorId, payloadJson: { from: previous.status, to: row.status },
    });
    return row;
  });
}
