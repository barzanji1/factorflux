export const STAFF_PRESENCE_HEARTBEAT_MS = 15_000;
export const STAFF_PRESENCE_TIMEOUT_MS = 45_000;
export const STAFF_PRESENCE_POLL_MS = 10_000;
export const STAFF_PRESENCE_IDLE_MS = 5 * 60_000;
export const STAFF_PRESENCE_ROLES = ["admin", "manager", "employee"] as const;

export type AgentPresenceStatus = "online" | "offline" | "unknown";
export type StaffPresenceDirectory = {
  serverTime: number;
  timeoutMs: number;
  agents: { userId: string; lastSeenAt: number | null; online: boolean }[];
};
