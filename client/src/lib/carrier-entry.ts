import type { LoadType } from "@shared/load-types";

/**
 * Which welcome-screen card a carrier came through. This only chooses wording and
 * a default selection: permitted load types always come from the server.
 */
export const DUMP_SIGN_IN_PATH = "/login?portal=1&carrier=dump";
export const DUMP_APPLY_PATH = "/apply/carrier?type=dump";
const KEY = "ff-carrier-entry";

export const isDumpSignIn = (search: string) => new URLSearchParams(search).get("carrier") === "dump";
export const isDumpApplication = (search: string) => new URLSearchParams(search).get("type") === "dump";

export const WELCOME_ENTRIES = [
  { id: "carrier", title: "Carriers", detail: "Manage loads, funding and documents.", signIn: "Carrier Sign In", signInPath: "/login?portal=1", applyPath: "/apply/carrier" },
  { id: "dump", title: "Dump Carriers", detail: "Submit truck tickets and track funding.", signIn: "Dump Carrier Sign In", signInPath: DUMP_SIGN_IN_PATH, applyPath: DUMP_APPLY_PATH },
  { id: "broker", title: "Brokers", detail: "Confirm invoices and review activity.", signIn: "Broker Sign In", signInPath: "/login?portal=1", applyPath: "/apply/broker" },
] as const;

/** Each visit to the customer sign-in page replaces the previous choice. */
export function rememberCarrierEntry(search: string) {
  try {
    if (isDumpSignIn(search)) sessionStorage.setItem(KEY, "dump");
    else sessionStorage.removeItem(KEY);
  } catch { /* Private browsing: the carrier chooses the load type on the form. */ }
}

/** The dump default applies only when the server already permits dump loads. */
export function preferredLoadType(permitted: readonly LoadType[]): LoadType | "" {
  let dump = false;
  try { dump = sessionStorage.getItem(KEY) === "dump"; } catch { /* No preference. */ }
  return dump && permitted.includes("dump_truck_ticket") ? "dump_truck_ticket" : "";
}
