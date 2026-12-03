import { desc } from "drizzle-orm";
import { brokerAuthorityChecks, carrierAuthorityChecks, clients } from "@shared/schema";
import { eq } from "drizzle-orm";
import { db } from "../db";

// Deduplicate history in PostgreSQL, not after transferring every historical
// raw provider payload into Node. Keep complete latest-row response shapes.
export function latestBrokerAuthorityQuery(database = db) {
  return database.selectDistinctOn([brokerAuthorityChecks.entityType, brokerAuthorityChecks.entityId])
    .from(brokerAuthorityChecks)
    .orderBy(brokerAuthorityChecks.entityType, brokerAuthorityChecks.entityId,
      desc(brokerAuthorityChecks.checkedAt), desc(brokerAuthorityChecks.id));
}

export function latestCarrierAuthorityQuery(database = db) {
  return database.selectDistinctOn([carrierAuthorityChecks.carrierId],
    { check: carrierAuthorityChecks, entityName: clients.name })
    .from(carrierAuthorityChecks)
    .leftJoin(clients, eq(carrierAuthorityChecks.carrierId, clients.id))
    .orderBy(carrierAuthorityChecks.carrierId, desc(carrierAuthorityChecks.checkedAt), desc(carrierAuthorityChecks.id));
}
