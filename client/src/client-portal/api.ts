import { apiUrl } from "@/lib/native-platform";

export type Client = { id: number; carrierId: number; companyName: string };
export type Session = { token: string; client: Client };
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
export type Dashboard = { activeSubmissionCount: number; pendingReviewCount: number; fundedCount: number; totalFundedAmount: string; fundedThisWeekCount: number; fundedThisWeekTotal: string };
export type Submission = {
  id: number; invoiceNumber: string; invoiceDate?: string | null; loadNumber: string; brokerName: string; amount: string;
  status?: string; submittedAt: string; fundingStatus: "received" | "under_review" | "funded";
  step1ReceivedAt?: string | null; step2ReviewedAt?: string | null; step3FundedAt?: string | null;
  loadType?: string; branchName?: string; code?: string; lumper?: boolean; driverName?: string;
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
async function readStored(): Promise<Session | null> {
  if (memorySession) return memorySession;
  try {
    if (nativeRuntime()) {
      const { Preferences } = await import("@capacitor/preferences");
      const result = await Preferences.get({ key: SESSION_KEY });
      if (result.value) memorySession = JSON.parse(result.value) as Session;
    } else {
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw) memorySession = JSON.parse(raw) as Session;
    }
  } catch { memorySession = null; }
  if (memorySession) {
    try {
      const { token, client } = memorySession;
      const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      // This is only an expiry/corruption hint. The API verifies signatures,
      // current account status, binding, audience and issuer on every request.
      if (!Number.isInteger(client?.id) || !Number.isInteger(client?.carrierId) ||
          !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) {
        await clearSession();
      } else accountKey = `${client.id}:${client.carrierId}`;
    } catch { await clearSession(); }
  }
  return memorySession;
}
export async function getSession() { return readStored(); }
export async function setSession(session: Session) {
  const next = `${session.client.id}:${session.client.carrierId}`;
  if (accountKey && next !== accountKey) portalQueryClientClear?.();
  accountKey = next;
  memorySession = session;
  if (nativeRuntime()) {
    const { Preferences } = await import("@capacitor/preferences");
    await Preferences.set({ key: SESSION_KEY, value: JSON.stringify(session) });
  } else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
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
  if (typeof window !== "undefined") window.dispatchEvent(new Event("client:session-cleared"));
}
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = await readStored();
  const headers = new Headers(init.headers || {});
  if (!(init.body instanceof FormData) && init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type","application/json");
  if (session?.token) headers.set("Authorization",`Bearer ${session.token}`);
  let response: Response;
  const endpoint = path.startsWith("/api/") ? path : `/api/client${path.startsWith("/") ? path : `/${path}`}`;
  try { response = await fetch(apiUrl(endpoint), { ...init, headers, credentials:"omit" }); }
  catch { throw new ApiError("Unable to connect. Check your connection and try again."); }
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (session && memorySession?.token !== session.token) throw new ApiError("The carrier session changed. Please retry.", 401);
  if (!response.ok) {
    if (response.status === 401) await clearSession();
    throw new ApiError(body?.message || `Request failed (${response.status}).`,response.status,body?.details);
  }
  return body as T;
}
export function portalPath(path: string) { return `/api/client${path}`; }
export async function login(email: string,password: string) {
  const response = await request<{token:string;expiresIn:number;client:Client}>("/api/client/login",{method:"POST",body:JSON.stringify({email,password})});
  await setSession({token:response.token,client:response.client});
  return response;
}
export async function logout() {
  try {
    if (nativeRuntime()) {
      const { unregisterNativePush } = await import("@/lib/client-native");
      await unregisterNativePush(request);
    }
  } finally {
    // Local access must always end, including when the device is offline.
    await clearSession();
  }
}
export const fmtMoney = (value?: string | number | null) => value == null ? "—" : new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(Number(value));
export const fmtDate = (value?: string | null) => value ? new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}).format(new Date(value)) : "Not yet";
