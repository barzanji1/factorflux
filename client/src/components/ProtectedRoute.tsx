import "@/styles/ff-institutional-workspace.css";
import { useAuth } from "@/hooks/useAuth";
import { Loader2 } from "lucide-react";
import { Redirect, useLocation } from "wouter";
import AccessDenied from "@/pages/access-denied";
import { pathToPermission, canReviewAccessApplications } from "@/lib/routePermissions";
import { AlertCircle, RotateCcw } from "lucide-react";
import { NeuButton, NeuCard, NeuPageShell } from "@/styles/neu";
import { NeuNotice } from "@/components/shared/NeuNotice";
import { AppShell } from "@/components/layout/AppShell";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, permissionsLoaded, permissionsReadyForRoute, permissionsError, refreshPermissions, hasPermission, user } = useAuth();
  const [location] = useLocation();


  const checkingRouteAccess = isAuthenticated && !isLoading && user?.role !== "admin"
    && !permissionsError && (!permissionsReadyForRoute || !permissionsLoaded);

  if (checkingRouteAccess) {
    // Keep navigation in the current design while destination permissions refresh.
    // The destination itself must remain unmounted until access is confirmed.
    return (
      <AppShell title="Loading page…" neu>
        <NeuCard className="flex items-center gap-3 p-5" role="status" aria-live="polite">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#27aab8]" aria-hidden="true" />
          <p className="text-sm text-[#596d70]">Checking page access…</p>
        </NeuCard>
      </AppShell>
    );
  }

  if (isLoading) {
    return (
      <NeuPageShell className="ff-institutional-root flex min-h-screen items-center justify-center p-6">
        <NeuCard className="p-6 text-center" role="status" aria-live="polite">
          <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-[#27aab8]" />
          <p className="text-[#888]" data-boot-pending>Verifying authentication...</p>
        </NeuCard>
      </NeuPageShell>
    );
  }

  if (!isAuthenticated) {
    return <Redirect to="/login" />;
  }
  if (user?.role !== "admin" && permissionsError && !permissionsLoaded) {
    return <NeuPageShell className="ff-institutional-root flex min-h-[100dvh] items-center justify-center p-6">
      <NeuNotice severity="block" role="alert" className="max-w-lg">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#b46a37]" />
          <div><h1 className="text-base font-bold text-[#344d48]">Access check could not finish</h1><p className="mt-1 text-sm text-[#687b75]">{permissionsError}</p>
            <NeuButton variant="accent" className="mt-4 min-h-9 px-4" onClick={() => void refreshPermissions()}><RotateCcw className="h-4 w-4" />Retry access check</NeuButton>
          </div>
        </div>
      </NeuNotice>
    </NeuPageShell>;
  }

  const requiredPermission = pathToPermission(location);
  const reviewer = requiredPermission === "portal_submissions"
    && canReviewAccessApplications(user?.role, ["carriers", "brokers"].filter(hasPermission));
  if (requiredPermission && user?.role !== "admin" && !hasPermission(requiredPermission) && !reviewer) {
    return <AccessDenied className="ff-institutional-root" />;
  }

  return <>{children}</>;
}