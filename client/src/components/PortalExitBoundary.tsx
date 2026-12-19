import { useSyncExternalStore, type ReactNode } from "react";
import { subscribeExit, exitState, retryPortalExit } from "../lib/customer-sign-out";

// Unmount protected route trees (including pollers) before any network wait.
export function PortalExitBoundary({ role, children }: { role: "carrier" | "broker"; children: ReactNode }) {
  const state = useSyncExternalStore(subscribeExit, exitState);
  if (state === "idle") return <>{children}</>;
  return (
    <main className={role === "carrier" ? "client-portal cp-auth-wrap" : "broker-portal bp-exit"}>
      {state === "failed" ? (
        <section role="alert">
          Sign-out could not be confirmed. Your workspace is locked.{" "}
          <button
            type="button"
            className={role === "carrier" ? "cp-btn" : "bp-button"}
            onClick={() => void retryPortalExit()}
          >
            Retry sign out
          </button>
        </section>
      ) : (
        <p role="status">
          {state === "slow"
            ? "Sign-out is taking longer than expected. Your workspace remains locked."
            : "Workspace locked"}
        </p>
      )}
    </main>
  );
}
