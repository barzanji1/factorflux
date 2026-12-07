import React, {useId} from "react";

/** Shared dashboard cylinder, retaining signed geometry and theme reflections. */
export function CylinderBar(props: { x?: number; y?: number; width?: number; height?: number; fill?: string; value?: number }) {
  const gradientId = `collections-cylinder-${useId().replace(/:/g, "")}`;
  const { x = 0, y: inputY = 0, width = 0, height: inputHeight = 0 } = props;
  if (!Number.isFinite(inputHeight) || inputHeight === 0 || width <= 0 || props.value === 0) return null;
  const height = Math.abs(inputHeight), y = inputHeight < 0 ? inputY + inputHeight : inputY;
  const radius = Math.min(width / 2, height / 4, 8);
  return <g aria-hidden="true"><defs>
    <linearGradient id={`${gradientId}-body`} x1="0" x2="1" y1="0" y2="0">
      <stop offset="0%" stopColor="var(--ff-chart-cylinder-edge)" />
      <stop offset="42%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" />
      <stop offset="100%" stopColor="var(--ff-chart-cylinder-edge)" />
    </linearGradient>
    <linearGradient id={`${gradientId}-cap`} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0%" stopColor="var(--ff-chart-cylinder-top)" />
      <stop offset="100%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" />
    </linearGradient>
  </defs>
    <rect x={x} y={y+radius} width={width} height={Math.max(0,height-radius)} fill={`url(#${gradientId}-body)`} />
    <ellipse cx={x+width/2} cy={y+radius} rx={width/2} ry={radius} fill={`url(#${gradientId}-cap)`} />
    <ellipse cx={x+width/2} cy={y+height} rx={width/2} ry={radius*.52} fill="var(--ff-chart-cylinder-edge)" opacity=".38" />
  </g>;
}
