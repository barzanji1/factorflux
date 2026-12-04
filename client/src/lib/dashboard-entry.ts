import type { QueryClient } from "@tanstack/react-query";
import type { DashboardFinancial, DashboardFollowUps } from "@shared/agent-dashboard";
import { DASHBOARD_STALE_TIME } from "./dashboard-freshness";
import { pathToPermission } from "./routePermissions";

type Viewer = { id: string; role: string };
type EntrySections = { followups: DashboardFollowUps; financial: DashboardFinancial };

export function dashboardEntryQuery<K extends keyof EntrySections>(section: K, viewer: Viewer) {
  return {
    queryKey: [`/api/agent-dashboard/${section}`, viewer.id, viewer.role],
    staleTime: DASHBOARD_STALE_TIME,
    retry: false as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<EntrySections[K]> => {
      const response = await fetch(`/api/agent-dashboard/${section}`, { credentials: "include", signal });
      if (!response.ok) throw new Error(`Dashboard ${section} request failed (${response.status}).`);
      const data = await response.json() as EntrySections[K];
      if (data.viewer?.id !== viewer.id || data.viewer?.role !== viewer.role) {
        throw new Error("This response does not match the signed-in account.");
      }
      return data;
    },
  };
}

/** Start immediately after verified login; never wait on data to enter. */
export function prefetchDashboardEntry(client: QueryClient, viewer: Viewer, permissions: readonly string[]) {
  const required = pathToPermission("/");
  if (viewer.role !== "admin" && required && !permissions.includes(required)) return;
  void client.prefetchQuery(dashboardEntryQuery("followups", viewer));
  void client.prefetchQuery(dashboardEntryQuery("financial", viewer));
}
