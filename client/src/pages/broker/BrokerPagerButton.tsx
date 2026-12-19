import type { ComponentProps } from "react";

// Use the portal's native Arctic button surface, not the staff bevel variant.
export function BrokerPagerButton({ children, ...props }: ComponentProps<"button">) {
  return <button {...props} type="button" className="bp-button quiet">{children}</button>;
}
