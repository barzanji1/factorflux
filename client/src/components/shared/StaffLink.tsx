import { forwardRef, type AnchorHTMLAttributes } from "react";
import { Link } from "wouter";
import { staffLinkTarget } from "@/lib/route-intent";

/** Preserve the anchor's native semantics, but keep staff records in the SPA. */
export const StaffLink = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement>>(
  ({ href = "", ...props }, ref) => {
    const internal = typeof window !== "undefined" && staffLinkTarget(href, window.location.href);
    if (!internal || props.download !== undefined) return <a {...props} href={href} ref={ref} />;
    return <Link {...props} href={internal} ref={ref} />;
  },
);
StaffLink.displayName = "StaffLink";
