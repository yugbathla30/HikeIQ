/** The shape of a route's profile, drawn small. `heights` are evenly spaced along the route. */
export function Outline({ heights, className }: { heights: number[]; className?: string }) {
  const low = Math.min(...heights);
  // At least 150 m from bottom to top, so a flat walk looks flat.
  const span = Math.max(150, Math.max(...heights) - low);
  const step = 100 / (heights.length - 1);
  const line = heights.map((h, i) => `${(i * step).toFixed(2)} ${(30 - ((h - low) / span) * 28).toFixed(2)}`).join('L');
  return (
    <svg className={className} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <path d={`M${line}L100 32L0 32Z`} fill="currentColor" />
    </svg>
  );
}
