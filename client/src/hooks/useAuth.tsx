import { markPortal, portalTransition } from "@/lib/portal-performance";
import React, { createContext, ReactNode, useContext, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { prepareNativeSwitch, resetBrowserIdentity } from "@/lib/identity-boundary";
import { flushSync } from "react-dom";
import { useLocation } from "wouter";
import { createPermissionRefresh, samePermissions } from "@/lib/permission-refresh";
import { toast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import { prefetchDashboardEntry } from "@/lib/dashboard-entry";
import { staffEntryGate } from "@/lib/staff-entry-readiness";
import { bindAccentUser, clearAccentUser } from "@/lib/accent-theme";

interface User {
  id: string;
  username: string;
  role: string;
  name?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  verified?: boolean;
  profileImageUrl?: string;
  accentTheme?: string;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  permissions: string[];
  permissionsLoaded: boolean;
  permissionsLoading: boolean;
  permissionsReadyForRoute: boolean;
  permissionsError: string | null;
  refreshPermissions: () => Promise<void>;
  hasPermission: (key: string) => boolean;
  login: (username: string, password: string) => Promise<boolean | "external">;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

async function fetchPermissions(): Promise<string[]> {
  const res = await fetch("/api/auth/permissions", { credentials: "include", cache: "no-store" });
  if (!res.ok) throw Object.assign(new Error("Unable to refresh access permissions. Please retry."), { status: res.status });
  const data = await res.json();
  if (!Array.isArray(data.permissions) || data.permissions.some((key: unknown) => typeof key !== "string")) {
    throw new Error("The server returned invalid permissions. Please retry.");
  }
  return data.permissions;
}

async function permissionsFromSession(result: { permissions?: unknown }): Promise<string[]> {
  return Array.isArray(result.permissions) && result.permissions.every((key: unknown) => typeof key === "string")
    ? result.permissions : fetchPermissions();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [permissionsLoading, setPermissionsLoading] = useState(true);
  const [permissionsError, setPermissionsError] = useState<string | null>(null);
  const activeUser = useRef<string | undefined>();
  activeUser.current = user?.id;
  const refresh = useRef(createPermissionRefresh<string[]>());
  const refreshWarningShown = useRef(false);
  const lastPermissionPath = useRef(location);
  const loginPending = useRef(false);
  const sessionGeneration = useRef(0);

  const clearSession = useCallback(() => {
    clearAccentUser();
    ++sessionGeneration.current;
    staffEntryGate.reset();
    refresh.current.invalidate();
    queryClient.clear();
    activeUser.current = undefined;
    setUser(null);
    setIsLoading(false);
    setIsAuthenticated(false);
    setPermissions([]);
    setPermissionsLoaded(false);
    setPermissionsLoading(false);
    setPermissionsError(null);
    localStorage.removeItem("isAuthenticated");
    localStorage.removeItem("user");
  }, []);

  const refreshPermissions = useCallback(async () => {
    const userId = user?.id;
    if (!userId) return;
    if (!permissionsLoaded) setPermissionsLoading(true);
    await refresh.current.run(userId, fetchPermissions, next => {
      if (activeUser.current !== userId) return;
      // An unchanged background result must not rerender every auth consumer.
      setPermissions(previous => samePermissions(previous, next) ? previous : next);
      setPermissionsLoaded(true);
      setPermissionsError(null);
      setPermissionsLoading(false);
      refreshWarningShown.current = false;
    }, error => {
      if (activeUser.current !== userId) return;
      if ((error as { status?: number })?.status === 401) {
        clearSession();
        return;
      }
      setPermissionsError(error instanceof Error ? error.message : "Unable to refresh permissions.");
      setPermissionsLoading(false);
      if (!refreshWarningShown.current) {
        refreshWarningShown.current = true;
        toast({ title: "Access refresh delayed", description: "Could not refresh your permissions. Retrying on your next navigation or focus.", variant: "destructive" });
      }
    });
  }, [user?.id, permissionsLoaded, clearSession]);

  const hasPermission = useCallback((key: string): boolean => {
    if (user?.role === "admin") return true;
    if (permissions.includes(key)) return true;
    if (key === "ar_reviews" && permissions.includes("reports")) return true;
    return false;
  }, [user?.role, permissions]);

  const checkAuth = useCallback(async () => {
    const generation = sessionGeneration.current;
    try {
      setPermissionsLoaded(false);
      setPermissionsLoading(true);
      console.log("Checking authentication...");
      const authFlag = localStorage.getItem("isAuthenticated");
      const userData = localStorage.getItem("user");

      console.log("LocalStorage - isAuthenticated:", authFlag, "userData:", !!userData);

      if (authFlag === "true" && userData && window.location.pathname !== "/login") {
        // A cached hint selects verification, never authenticated API access.
        JSON.parse(userData);

        const response = await fetch("/api/auth/verify", { credentials: "include" });
        if (generation !== sessionGeneration.current) return;
        if (!response.ok) {
          clearAccentUser();
          console.log("Server verification failed, clearing auth state");
          localStorage.removeItem("isAuthenticated");
          localStorage.removeItem("user");
          setUser(null);
          setIsAuthenticated(false);
          setPermissions([]);
        } else {
          console.log("Server verification successful");
          const verifyData = await response.json();
          if (!verifyData.user?.id || !verifyData.user?.role) throw new Error("Invalid verified session.");
          const perms = await permissionsFromSession(verifyData);
          if (generation !== sessionGeneration.current) return;
          bindAccentUser(verifyData.user.id, verifyData.user.accentTheme);
          setUser(verifyData.user);
          setIsAuthenticated(true);
          localStorage.setItem("user", JSON.stringify(verifyData.user));
          setPermissions(perms);
          setPermissionsLoaded(true);
          setPermissionsError(null);
        }
      } else {
        console.log("No valid auth data in localStorage");
        clearAccentUser();
        setUser(null);
        setIsAuthenticated(false);
        setPermissions([]);
        setPermissionsLoaded(true);
      }
    } catch (error) {
      if (generation !== sessionGeneration.current) return;
      console.error("Auth check failed:", error);
      clearAccentUser();
      setUser(null);
      setIsAuthenticated(false);
      setPermissions([]);
      setPermissionsLoaded(true);
      localStorage.removeItem("isAuthenticated");
      localStorage.removeItem("user");
    } finally {
      if (generation === sessionGeneration.current) {
        setPermissionsLoading(false);
        setIsLoading(false);
      }
    }
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<boolean | "external"> => {
    if (loginPending.current) return false;
    loginPending.current = true;
    const generation = sessionGeneration.current;
    try {
      markPortal("credentials");
      await prepareNativeSwitch();
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        credentials: "include",
      });

      if (response.ok) {
        const result = await response.json();
        await resetBrowserIdentity();
        if (result.identity?.role === "carrier" || result.identity?.role === "broker") {
          markPortal("authenticated");
          clearAccentUser();
          const allowed = result.identity.role === "carrier" ? ["/portal", "/portal/dashboard?legacy=1"] : ["/broker/activity"];
          if (!allowed.includes(result.landingPage)) throw new Error("Invalid customer destination.");
          queryClient.clear();
          localStorage.removeItem("isAuthenticated");
          localStorage.removeItem("user");
          localStorage.removeItem("ff-client-session");
          localStorage.setItem("ff-access-role", result.identity.role);
          if (result.identity.role === "carrier") localStorage.setItem("ff-client-portal", "1");
          else localStorage.removeItem("ff-client-portal");
          portalTransition();
          window.location.replace(result.landingPage);
          return "external";
        }
        localStorage.removeItem("ff-access-role");
        localStorage.removeItem("ff-client-portal");
        localStorage.removeItem("ff-client-session");
        // Reuse the fresh server snapshot; fall back safely during a rolling
        // release against an older server, never to locally cached permissions.
        const perms = await permissionsFromSession(result);
        if (generation !== sessionGeneration.current) return false;
        ++sessionGeneration.current;
        refresh.current.invalidate();
        refreshWarningShown.current = false;
        lastPermissionPath.current = "/";
        bindAccentUser(result.user.id, result.user.accentTheme);
        localStorage.setItem("isAuthenticated", "true");
        localStorage.setItem("user", JSON.stringify(result.user));
        // A code cache is session-independent; financial/API data is not.
        // Never reuse a previous identity's indefinitely-fresh query entries.
        queryClient.clear();
        staffEntryGate.begin();
        prefetchDashboardEntry(queryClient, result.user, perms);
        // Wouter's history update is synchronous. Commit the verified session
        // first, even when the prepared destination resolves in this microtask.
        flushSync(() => {
          setUser(result.user);
          setIsAuthenticated(true);
          setPermissions(perms);
          setPermissionsLoaded(true);
          setPermissionsError(null);
          setPermissionsLoading(false);
          setIsLoading(false);
        });

        return true;
      }
      return false;
    } catch (error) {
      console.error("Login failed:", error);
      throw error;
    } finally {
      loginPending.current = false;
    }
  }, []);

  const logout = useCallback(async () => {
    const { disableUnifiedPush } = await import("@/lib/unified-push");
    await disableUnifiedPush();
    const response = await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    if (!response.ok) throw new Error("Sign-out could not be completed safely. Please retry.");
    await resetBrowserIdentity();
    clearSession();
  }, [clearSession]);

  useEffect(() => {
    checkAuth();
  }, []);

  // Initial authentication still requires server verification and permissions.
  // Later navigations use that verified snapshot while revalidating in parallel.
  // Every staff API independently enforces current server-side permissions.
  useEffect(() => {
    if (!isAuthenticated || isLoading || location === "/login" || lastPermissionPath.current === location) return;
    lastPermissionPath.current = location;
    void refreshPermissions();
  }, [location, isAuthenticated, isLoading, refreshPermissions]);

  // Next-navigation refresh works across devices; focus and cross-tab signals
  // additionally refresh an already-open agent page without waiting for polling.
  useEffect(() => {
    if (!isAuthenticated) return;
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("factorflux-permissions") : null;
    const updated = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string }>).detail;
      channel?.postMessage(detail);
      if (detail?.userId === user?.id) void refreshPermissions();
    };
    if (channel) channel.onmessage = event => {
      if (event.data?.userId === user?.id) void refreshPermissions();
    };
    const focus = () => { if (document.visibilityState === "visible") void refreshPermissions(); };
    const visible = () => { if (document.visibilityState === "visible") focus(); };
    window.addEventListener("factorflux:permissions-changed", updated);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visible);
    const interval = setInterval(focus, 60000);
    return () => {
      clearInterval(interval);
      channel?.close();
      window.removeEventListener("factorflux:permissions-changed", updated);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [isAuthenticated, user?.id, refreshPermissions]);

  const value = useMemo(() => ({
        user,
        isLoading,
        isAuthenticated,
        permissions,
        permissionsLoaded,
        permissionsLoading,
        permissionsReadyForRoute: permissionsLoaded,
        permissionsError,
        refreshPermissions,
        hasPermission,
        login,
        logout,
        checkAuth,
      }), [user, isLoading, isAuthenticated, permissions, permissionsLoaded, permissionsLoading,
        permissionsError, refreshPermissions, hasPermission, login, logout, checkAuth]);
  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
