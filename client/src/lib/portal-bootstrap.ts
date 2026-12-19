import type { Profile, Dashboard, Submission, Page } from "../client-portal/api";
import type { BrokerPortalSession, BrokerPortalInvoicePage } from "@shared/broker-portal";
import { markPortal } from "./portal-performance";

type Snapshot = {
  carrier: { profile: Profile; dashboard: Dashboard; submissions: Page<Submission> };
  broker: { session: BrokerPortalSession; invoices: BrokerPortalInvoicePage };
};
// One authenticated response for one document. Never persisted, reused on a
// second mount, or accepted after a sibling tab changes the browser identity.
let entry: Partial<Snapshot> = {};
type DeviceBinding = { principal: string; registrationKey: string; csrfToken?: string };
let binding: DeviceBinding | undefined;
export function verifiedDeviceBinding() {
  return binding && epoch === localStorage.getItem("ff-identity-epoch") ? binding : undefined;
}
let epoch: string | null = null;
export async function bootstrap(role: keyof Snapshot) {
  entry = {};
  binding = undefined;
  const current = localStorage.getItem("ff-identity-epoch");
  markPortal("bootstrap-start");
  const response = await fetch(role === "carrier" ? "/api/client/bootstrap" : "/api/broker/bootstrap", {
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return false;
  const value = await response.json();
  if (current !== localStorage.getItem("ff-identity-epoch")) return false;
  if (
    role === "carrier"
      ? !(value?.profile?.id && value.profile.carrierId && value.dashboard && value.submissions)
      : !(value?.session?.user?.id && value.session.csrfToken && value.invoices)
  )
    return false;
  if (typeof value.registrationKey === "string")
    binding = {
      principal: role === "carrier" ? `carrier:${value.profile.id}` : `broker:${value.session.user.id}`,
      registrationKey: value.registrationKey,
      csrfToken: value.session?.csrfToken,
    };
  epoch = current;
  entry = { [role]: value };
  markPortal("verified-profile");
  return true;
}
export function takeEntry<K extends keyof Snapshot>(role: K): Snapshot[K] | undefined {
  const data = entry[role];
  entry = {};
  if (data && epoch === localStorage.getItem("ff-identity-epoch")) return data;
}
