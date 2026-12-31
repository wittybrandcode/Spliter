interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Custom broadcast icon for the Split-Tree Layout Builder:
 * Asymmetric 16:9 multi-zone frame with a vertical divider grip and stacked sub-zones.
 */
export function LayoutBuilderIcon({ size = 21, className = '' }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="square"
      strokeLinejoin="miter"
      className={className}
      aria-hidden="true"
    >
      {/* Outer 16:9 canvas frame */}
      <rect x="2" y="4" width="20" height="16" />
      {/* Asymmetric vertical split divider */}
      <line x1="10" y1="4" x2="10" y2="20" />
      {/* Stacked sub-zones on the left */}
      <line x1="2" y1="12" x2="10" y2="12" />
      {/* Active main zone indicator block */}
      <rect x="13" y="7" width="6" height="10" fill="currentColor" fillOpacity="0.24" stroke="none" />
      {/* Subtle draggable split handle grip on divider */}
      <line x1="10" y1="9.5" x2="10" y2="14.5" strokeWidth="3.2" />
    </svg>
  );
}

/**
 * Custom broadcast icon for the Lower-Third Graphics Studio:
 * 16:9 monitor frame displaying a classic two-tier lower-third bar with accent edge.
 */
export function LowerThirdStudioIcon({ size = 21, className = '' }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="square"
      strokeLinejoin="miter"
      className={className}
      aria-hidden="true"
    >
      {/* Outer 16:9 screen frame */}
      <rect x="2" y="4" width="20" height="16" />
      {/* Lower-third vertical accent bar */}
      <rect x="5" y="12" width="2.2" height="5.2" fill="currentColor" stroke="none" />
      {/* Primary name bar */}
      <rect x="8.2" y="12" width="10.8" height="2.6" fill="currentColor" stroke="none" />
      {/* Secondary role sub-bar */}
      <rect x="8.2" y="15.3" width="7" height="1.9" fill="currentColor" fillOpacity="0.58" stroke="none" />
    </svg>
  );
}
