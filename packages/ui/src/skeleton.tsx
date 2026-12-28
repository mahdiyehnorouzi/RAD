import type { CSSProperties, ReactNode } from "react";
import "./skeleton.css";

export function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`rad-skeleton${className ? ` ${className}` : ""}`}
      style={style}
      aria-hidden="true"
    />
  );
}

export function SkeletonScreen({
  children,
  className = "",
  label = "Loading",
}: {
  children: ReactNode;
  className?: string;
  /** Accessible name for the busy region (pass i18n string from the app). */
  label?: string;
}) {
  return (
    <div
      className={`rad-skeleton-screen${className ? ` ${className}` : ""}`}
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={label}
    >
      {children}
    </div>
  );
}

export function CardListSkeleton({
  count = 3,
  className = "",
  label = "Loading",
}: {
  count?: number;
  className?: string;
  label?: string;
}) {
  return (
    <SkeletonScreen className={className} label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div className="rad-skeleton-card" key={index}>
          <Skeleton className="rad-skeleton-line short" />
          <Skeleton className="rad-skeleton-line medium" />
          <Skeleton className="rad-skeleton-line short" />
        </div>
      ))}
    </SkeletonScreen>
  );
}
