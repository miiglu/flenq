import type { ReactNode } from "react";
import { Tile } from "@carbon/react";

/**
 * Page layout with a sticky right rail: content fills the row (so the left and
 * right page gaps stay equal on wide screens), a 340px rail sticks beside it
 * (under the header, plus the dashboard sub-header when `stickyTop` accounts
 * for it). Wraps below the content on narrow screens, so no media query is
 * needed.
 */
export function ContentWithRail({
  children,
  rail,
  stickyTop = 64,
}: {
  children: ReactNode;
  rail: ReactNode;
  /** Distance from the viewport top where the rail pins (px). */
  stickyTop?: number;
}) {
  return (
    <div style={{ display: "flex", gap: "2rem", alignItems: "flex-start", flexWrap: "wrap", width: "100%" }}>
      <div style={{ flex: "1 1 580px", minWidth: 0 }}>{children}</div>
      <aside
        style={{
          flex: "0 0 400px",
          position: "sticky",
          top: stickyTop,
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        {rail}
      </aside>
    </div>
  );
}

/** One card in the rail — a Carbon Tile with a small section heading. */
export function RailCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Tile style={{ padding: "1rem" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <p
          style={{
            fontSize: "0.6875rem",
            fontWeight: 700,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "var(--cds-text-secondary)",
            margin: "0 0 0.75rem",
          }}
        >
          {title}
        </p>
        {action}
      </div>
      {children}
    </Tile>
  );
}

/** Label/value row used by the statistics card. */
export function RailStat({ label, value, tone }: { label: string; value: ReactNode; tone?: "danger" }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "0.25rem 0" }}>
      <span style={{ fontSize: "0.8125rem", color: "var(--cds-text-secondary)" }}>{label}</span>
      <span
        style={{
          fontSize: "1rem",
          fontWeight: 700,
          fontFamily: "Geist, sans-serif",
          color: tone === "danger" ? "var(--cds-support-error)" : "var(--cds-text-primary)",
        }}
      >
        {value}
      </span>
    </div>
  );
}
