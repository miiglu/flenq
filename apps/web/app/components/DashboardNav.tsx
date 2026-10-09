/**
 * Dashboard sub-header — the second nav tier. Rendered only by dashboard-section
 * routes (Flows / Runs / Database), fixed directly under the Carbon top header
 * (48px tall). Top-level pages (Editor, Settings) do not show it.
 */
const ITEMS = [
  { label: "Flows", to: "/dashboard", id: "flows" as const },
  { label: "Instances", to: "/instances", id: "instances" as const },
  { label: "Runs", to: "/dashboard/runs", id: "runs" as const },
  { label: "Database", to: "/database", id: "database" as const },
];

export function DashboardNav({ current }: { current: "flows" | "instances" | "runs" | "database" }) {
  return (
    <nav
      aria-label="Dashboard"
      style={{
        position: "fixed",
        top: 48,
        left: 0,
        right: 0,
        zIndex: 60,
        height: 40,
        background: "var(--cds-background)",
        borderBottom: "1px solid var(--cds-border-subtle-01)",
        display: "flex",
        alignItems: "stretch",
        gap: "1.5rem",
        paddingLeft: "clamp(1.25rem, 6vw, 7rem)",
        paddingRight: "1.25rem",
      }}
    >
      {ITEMS.map((item) => {
        const active = item.id === current;
        return (
          <a
            key={item.id}
            href={item.to}
            aria-current={active ? "page" : undefined}
            style={{
              display: "flex",
              alignItems: "center",
              fontSize: "0.875rem",
              fontWeight: 600,
              fontFamily: "Geist, sans-serif",
              color: active ? "var(--cds-text-primary)" : "var(--cds-text-secondary)",
              textDecoration: "none",
              borderBottom: active ? "2px solid var(--cds-border-interactive)" : "2px solid transparent",
              marginBottom: "-1px",
            }}
          >
            {item.label}
          </a>
        );
      })}
    </nav>
  );
}
