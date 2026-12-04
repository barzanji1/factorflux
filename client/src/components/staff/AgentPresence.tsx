import { useAgentPresence, useHasStaffPresence } from "@/hooks/useStaffPresence";
import type { AgentPresenceStatus } from "@shared/staff-presence";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

const statusLabel: Record<AgentPresenceStatus, string> = {
  online: "Online",
  offline: "Offline",
  unknown: "Status unavailable",
};

export function AgentPresence({
  userId,
  className,
  showLabel = true,
}: {
  userId: string | number | null | undefined;
  className?: string;
  showLabel?: boolean;
}) {
  const status = useAgentPresence(userId);
  const staffScope = useHasStaffPresence();
  if (!staffScope || userId == null || String(userId).trim() === "") return null;

  return (
    <span
      className={cn("print:hidden inline-flex shrink-0 items-center gap-1.5 align-middle text-[10px] font-medium leading-none", className)}
      role="img"
      aria-label={statusLabel[status]}
      title={statusLabel[status]}
      data-testid="agent-presence"
      data-agent-id={String(userId)}
      data-presence-status={status}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-2 w-2 rounded-full border",
          status === "online" && "border-[var(--ff-backoffice-success)] bg-[var(--ff-backoffice-success)]",
          status === "offline" && "border-[var(--ff-backoffice-muted)] bg-[var(--ff-backoffice-muted)]",
          status === "unknown" && "border-[var(--ff-backoffice-line-strong)] bg-transparent",
        )}
      />
      {showLabel && <span>{statusLabel[status]}</span>}
    </span>
  );
}

export function StaffName({
  userId,
  children,
  className,
  presenceClassName,
  showPresenceLabel = true,
}: {
  userId: string | number | null | undefined;
  children: ReactNode;
  className?: string;
  presenceClassName?: string;
  showPresenceLabel?: boolean;
}) {
  const identifiedStaff = userId != null && String(userId).trim() !== "";
  return (
    <span className={cn("print:inline inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1", className)}>
      <span className="min-w-0">{children}</span>
      {identifiedStaff && (
        <AgentPresence userId={userId} className={presenceClassName} showLabel={showPresenceLabel} />
      )}
    </span>
  );
}
