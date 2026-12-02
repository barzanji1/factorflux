import { usePendingNavigation } from "@/lib/seamless-navigation";

function titleForTarget(target: string) {
  const pathname = target.split(/[?#]/u)[0] || "/";
  const segment = pathname.split("/").filter(Boolean).at(-1);
  if (!segment) return "Agent Dashboard";
  return segment.split("-").map(word => word ? word[0].toUpperCase() + word.slice(1) : "").join(" ");
}

export function NavigationPending() {
  const target = usePendingNavigation();
  // Keep the real source page interactive while its destination code prepares.
  // Sidebar buttons already show immediate intent; do not cover usable data
  // with a layout-measured skeleton or force synchronous ResizeObserver work.
  return <span className="sr-only" role="status" aria-live="polite">
    {target ? `Opening ${titleForTarget(target)}` : ""}
  </span>;
}

export default NavigationPending;
