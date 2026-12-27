import { beginPortalExit, isLeavingPortal } from "../lib/customer-sign-out";
import { resetBrowserIdentity } from "../lib/identity-boundary";
import { apiUrl } from "@/lib/native-platform";

export type Client = { id: number; carrierId: number; companyName: string };
export type Session = { token: string; client: Client };
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
export type Dashboard = { activeSubmissionCount: number; pendingReviewCount: number; fundedCount: number; totalFundedAmount: string; fundedThisWeekCount: number; fundedThisWeekTotal: string };
export type Submission = {
  id: number; invoiceNumber: string; invoiceDate?: string | null; loadNumber: string; brokerName: string; amount: string;
  status?: string; submittedAt: string; fundingStatus: "received" | "under_review" | "funded";
  step1ReceivedAt?: string | null; step2ReviewedAt?: string | null; step3FundedAt?: string | null;
  loadType?: string; billingMethod?: string; hoursWorked?: string | null; hourlyRate?: string | null; quantity?: string | null; unitRate?: string | null; fuelSurchargeAmount?: string | null; branchName?: string; code?: string; lumper?: boolean; driverName?: string;
  paymentType?: string; instructionsSubject?: string; instructionsDetails?: string; createdAt?: string;
  progress?: { fundingStatus: "received" | "under_review" | "funded"; step1ReceivedAt?: string | null; step2ReviewedAt?: string | null; step3FundedAt?: string | null; fundingVerified?: boolean; fundedAmount?: string | null };
};
export type DocumentItem = { id: number; documentType: string; originalName: string; mimeType: string; size: number; uploadedAt: string };
export type ClientNote = { id: number; message: string; senderType: "client" | "staff"; authorName: string; createdAt: string };
export type NotificationItem = { id: number; submissionId: number | null; title: string; body: string; createdAt: string; readAt: string | null };
export type Profile = { id: number; carrierId: number; companyName: string; contactName: string; email: string; phone: string; mcNumber: string };
export type Alert = { code: string; title?: string; message?: string; severity?: string; blocking?: boolean; requiresAcknowledgement?: boolean; description?: string };
export class ApiError extends Error { status: number; details?: any; constructor(message: string,status=0,details?:any){super(message);this.status=status;this.details=details;} }

const SESSION_KEY = "ff-client-session";
const PORTAL_FLAG = "ff-client-portal";
let memorySession: Session | null = null;
let accountKey = "";

function nativeRuntime() { return typeof window !== "undefined" && !!(window as any).Capacitor?.isNativePlatform?.(); }
async function readStored(onProfile?: (profile: Profile) => void): Promise<Session | null> {
  if (memorySession) return memorySession;
  let legacy: Session | null = null;
  try {
    if (nativeRuntime()) {
      const { Preferences } = await import("@capacitor/preferences");
      const result = await Preferences.get({ key: SESSION_KEY });
      if (result.value) {
        try { legacy = JSON.parse(result.value) as Session; }
        catch { await Preferences.remove({ key: SESSION_KEY }); }
      }
    } else {
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw) {
        try { legacy = JSON.parse(raw) as Session; }
        catch { localStorage.removeItem(SESSION_KEY); }
      }
    }
    const headers: Record<string, string> = {};
    if (typeof legacy?.token !== "string") legacy = null;
    // A fresh cookie login always wins over obsolete native Preferences.
    // Only upgrade a bearer when there is no authenticated cookie session.
    let response = await fetch(apiUrl("/api/client/profile"), { headers: {}, credentials: "include", cache: "no-store" });
    if (response.status === 401 && legacy?.token) {
      headers.Authorization = `Bearer ${legacy.token}`;
      response = await fetch(apiUrl("/api/client/session"), {
        method: "POST", headers, credentials: "include", cache: "no-store",
      });
    }
    if (!response.ok) {
      if (response.status !== 401 && response.status !== 403) throw new ApiError("Unable to verify your customer session.", response.status);
      await clearSession();
      return null;
    }
    const data = await response.json();
    const client = data.client ?? { id: data.id, carrierId: data.carrierId, companyName: data.companyName };
    if (!Number.isInteger(client.id) || !Number.isInteger(client.carrierId)) throw new Error("Invalid customer session.");
    await setSession({ token: "", client });
    if (!data.client && typeof data.email === "string" && accountKey === `${client.id}:${client.carrierId}`) onProfile?.(data);
    if (nativeRuntime()) {
      const { Preferences } = await import("@capacitor/preferences");
      await Preferences.remove({ key: SESSION_KEY });
    }
    localStorage.removeItem(SESSION_KEY);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    memorySession = null;
    throw new ApiError("Unable to verify your customer session. Please retry.");
  }
  return memorySession;
}
export async function getSession(onProfile?: (profile: Profile) => void) { return readStored(onProfile); }
export async function setSession(session: Session) {
  const next = `${session.client.id}:${session.client.carrierId}`;
  if (accountKey && next !== accountKey) portalQueryClientClear?.();
  accountKey = next;
  memorySession = session;
  // Credentials are never written to localStorage or native Preferences.
  localStorage.setItem("ff-access-role", "carrier");
  localStorage.setItem(PORTAL_FLAG, "1");
}
let portalQueryClientClear: (() => void) | undefined;
export function registerPortalQueryClear(fn: () => void) { portalQueryClientClear = fn; }
export async function clearSession() {
  memorySession = null; accountKey = "";
  portalQueryClientClear?.();
  if (nativeRuntime()) {
    const { Preferences } = await import("@capacitor/preferences");
    await Preferences.remove({ key: SESSION_KEY });
  } else localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(PORTAL_FLAG);
  localStorage.removeItem("ff-access-role");
  if (typeof window !== "undefined") window.dispatchEvent(new Event("client:session-cleared"));
}
export async function request<T>(path: string, init: RequestInit = {}, binary = false): Promise<T> {
  const cleanup = path==="/api/client/logout" || (path==="/push-token" && init.method==="DELETE");
  if (isLeavingPortal() && !cleanup) throw new ApiError("Workspace locked.",401);
  const session = await readStored();
  const headers = new Headers(init.headers || {});
  if (!(init.body instanceof FormData) && init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type","application/json");
  if (session?.token) headers.set("Authorization",`Bearer ${session.token}`);
  let response: Response;
  const endpoint = path.startsWith("/api/") ? path : `/api/client${path.startsWith("/") ? path : `/${path}`}`;
  try { response = await fetch(apiUrl(endpoint), { ...init, headers, credentials:"include" }); }
  catch { throw new ApiError("Unable to connect. Check your connection and try again."); }
  if (binary && response.ok) {
    const file = await response.blob();
    if (!session || memorySession !== session) throw new ApiError("The carrier session changed. Please retry.", 401);
    if (!/^(application\/pdf|text\/csv)\b/.test(file.type)) throw new ApiError("Report download unavailable.");
    return file as T;
  }
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (session && memorySession !== session) throw new ApiError("The carrier session changed. Please retry.", 401);
  if (!response.ok) {
    if (response.status === 401 && !isLeavingPortal()) await clearSession();
    throw new ApiError(body?.message || `Request failed (${response.status}).`,response.status,body?.details);
  }
  return body as T;
}
export function portalPath(path: string) { return `/api/client${path}`; }
export async function login(email: string,password: string) {
  const response = await request<{token:string;expiresIn:number;client:Client}>("/api/client/login",{method:"POST",body:JSON.stringify({email,password})});
  await resetBrowserIdentity();
  await setSession({token:response.token,client:response.client});
  return response;
}
export async function logout() {
  await beginPortalExit({
    devices: async signal => {
      const { disableUnifiedPush } = await import("@/lib/unified-push");
      await disableUnifiedPush(signal);
      if (nativeRuntime()) {
        const { unregisterNativePush } = await import("@/lib/client-native");
        await unregisterNativePush((path,init)=>request(path,{...init,signal}));
      }
    },
    revoke: async signal => {
      const result = await request<{success:boolean}>("/api/client/logout", { method: "POST",signal });
      if(result?.success!==true) throw new Error("Unconfirmed sign-out");
    },
    clear: async ()=>{await resetBrowserIdentity();await clearSession();},
  });
}
export const fmtMoney = (value?: string | number | null) => value == null ? "—" : new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(Number(value));
export const fmtDate = (value?: string | null) => value ? new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}).format(new Date(value)) : "Not yet";
