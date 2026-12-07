import { useId } from "react";

/** Existing FactorFlux mark geometry with instance-safe, static metallic paint. */
export function EarlDiamond({ className = "" }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return <svg viewBox="0 0 578.85 527.45" className={className} aria-hidden="true">
    <defs>
      <linearGradient id={`${id}-right`} x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop offset="0" stopColor="var(--ff-user-accent-text)" />
        <stop offset=".4" stopColor="var(--ff-user-accent)" />
        <stop offset="1" stopColor="color-mix(in srgb, var(--ff-user-accent) 32%, #102638)" />
      </linearGradient>
      <linearGradient id={`${id}-left`} x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop offset="0" stopColor="color-mix(in srgb, var(--ff-user-accent-text) 65%, white)" />
        <stop offset=".45" stopColor="var(--ff-user-accent)" />
        <stop offset="1" stopColor="color-mix(in srgb, var(--ff-user-accent) 48%, #102638)" />
      </linearGradient>
    </defs>
    <polygon points="315.13 209.18 422.86 316.92 476.05 263.73 315.13 102.8 315.13 0 553.15 238.02 578.85 263.73 553.15 289.43 474.26 368.32 474.27 368.32 448.56 394.02 315.13 527.45 315.13 424.65 371.46 368.32 315.13 311.99 315.13 209.18" fill={`url(#${id}-right)`} />
    <polygon points="155.99 316.92 263.72 209.19 263.72 311.99 207.4 368.32 263.72 424.64 263.72 527.45 25.7 289.43 0 263.73 25.7 238.02 263.72 0 263.72 102.81 102.8 263.73 155.99 316.92" fill={`url(#${id}-left)`} />
  </svg>;
}
