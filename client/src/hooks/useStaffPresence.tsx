import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "./useAuth";
import { startStaffPresence } from "@/lib/staff-presence";
import type { AgentPresenceStatus } from "@shared/staff-presence";

const StaffPresenceContext = createContext<Record<string, AgentPresenceStatus> | null>(null);

export function StaffPresenceProvider({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const userId = user?.id;
  const [state, setState] = useState<{ owner: string; statuses: Record<string, AgentPresenceStatus> }>({ owner: "", statuses: {} });
  useEffect(() => {
    if (!userId || isLoading) return;
    return startStaffPresence(statuses => setState(previous => {
      const keys = Object.keys(statuses);
      if (previous.owner === userId && keys.length === Object.keys(previous.statuses).length &&
          keys.every(key => statuses[key] === previous.statuses[key])) return previous;
      return { owner: userId, statuses };
    }));
  }, [userId, isLoading]);
  return <StaffPresenceContext.Provider value={!userId ? null : state.owner === userId ? state.statuses : {}}>
    {children}
  </StaffPresenceContext.Provider>;
}

export function useAgentPresence(userId: string | number | null | undefined): AgentPresenceStatus {
  const statuses = useContext(StaffPresenceContext);
  return !statuses || userId == null || !Object.hasOwn(statuses, String(userId)) ? "unknown" : statuses[String(userId)];
}

export function useHasStaffPresence() {
  return useContext(StaffPresenceContext) !== null;
}
