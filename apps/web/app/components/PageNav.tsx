import { Button } from "@carbon/react";
import { ChevronLeft, ChevronRight } from "@carbon/icons-react";

/**
 * Shared Prev / Page N / Next control under the dashboard tables.
 * Client-side tables (Flows, Instances) pass a `range` like "1-25 of 83";
 * server-paged lists (Runs) omit it and drive `hasNext` from a fetched+1 probe.
 */
export function PageNav({
  page,
  hasPrev,
  hasNext,
  onPage,
  range,
}: {
  page: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPage: (page: number) => void;
  range?: string;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "0.75rem", padding: "0.75rem 0 0" }}>
      {range && <span style={{ fontSize: "0.8125rem", color: "var(--cds-text-secondary)" }}>{range}</span>}
      <Button kind="ghost" size="sm" renderIcon={ChevronLeft} disabled={!hasPrev} onClick={() => onPage(page - 1)}>
        Prev
      </Button>
      <span style={{ fontSize: "0.8125rem", fontWeight: 600 }}>Page {page + 1}</span>
      <Button kind="ghost" size="sm" renderIcon={ChevronRight} disabled={!hasNext} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </div>
  );
}
