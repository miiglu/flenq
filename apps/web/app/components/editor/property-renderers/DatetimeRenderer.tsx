import { useMemo } from "react";
import { DatePicker, DatePickerInput, TimePicker, FormLabel, Stack } from "@carbon/react";
import type { Property } from "@flenq/shared";

type DatetimeProperty = Extract<Property, { type: "datetime" }>;

export function DatetimeRenderer({
  prop,
  value,
  onChange,
}: {
  prop: DatetimeProperty;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const includeTime = prop.includeTime ?? true;
  const format = prop.format ?? "iso";

  // value may be iso string or epoch ms number depending on block config
  const { dateStr, timeStr } = useMemo(() => {
    if (value == null || value === "") return { dateStr: "", timeStr: "" };
    let d: Date | null = null;
    if (typeof value === "number") d = new Date(value);
    else if (typeof value === "string") {
      const parsed = Date.parse(value as string);
      if (!Number.isNaN(parsed)) d = new Date(parsed);
      // epoch ms as string?
      else if (/^\d+$/.test(value as string)) d = new Date(Number(value));
    }
    if (!d || Number.isNaN(d.getTime())) return { dateStr: "", timeStr: "" };
    const yyyy = String(d.getFullYear()).padStart(4, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return { dateStr: `${mm}/${dd}/${yyyy}`, timeStr: `${hh}:${mi}` };
  }, [value]);

  function emit(datePart: string, timePart: string) {
    if (!datePart) {
      onChange("");
      return;
    }
    // Carbon DatePicker gives mm/dd/yyyy
    const m = datePart.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    let y = 0,
      mo = 0,
      da = 0;
    if (m) {
      mo = Number(m[1]) - 1;
      da = Number(m[2]);
      y = Number(m[3]);
    } else {
      const iso = Date.parse(datePart);
      if (!Number.isNaN(iso)) {
        const d = new Date(iso);
        y = d.getFullYear();
        mo = d.getMonth();
        da = d.getDate();
      }
    }
    let hh = 0,
      mi = 0;
    if (includeTime && timePart) {
      const tm = timePart.match(/(\d{1,2}):(\d{2})/);
      if (tm) {
        hh = Number(tm[1]);
        mi = Number(tm[2]);
      }
    }
    const d = new Date(y, mo, da, hh, mi, 0, 0);
    if (format === "epochms") onChange(d.getTime());
    else onChange(d.toISOString());
  }

  return (
    <Stack gap={3} style={{ maxWidth: "100%" }}>
      <FormLabel>{prop.displayName}</FormLabel>
      {prop.description && <p className="cds--label-description" style={{ whiteSpace: "normal", wordBreak: "break-word" }}>{prop.description}</p>}
      {/* Stack vertically on 320px inspector — no horizontal scroll */}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", maxWidth: "100%" }}>
        <DatePicker
          datePickerType="single"
          value={dateStr}
          onChange={(dates) => {
            const d = dates?.[0] ? (dates[0] as Date) : null;
            const ds = d
              ? `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`
              : dateStr;
            emit(ds, timeStr);
          }}
        >
          <DatePickerInput
            id={`${prop.name}-date`}
            placeholder="mm/dd/yyyy"
            labelText=""
            size="sm"
            min={prop.min}
            max={prop.max}
            style={{ maxWidth: "100%" }}
          />
        </DatePicker>
        {includeTime && (
          <TimePicker
            id={`${prop.name}-time`}
            labelText="Time"
            placeholder="hh:mm"
            value={timeStr}
            onChange={(e) => emit(dateStr, (e.target as HTMLInputElement).value)}
            size="sm"
            style={{ maxWidth: "100%" }}
          />
        )}
      </div>
      {value != null && value !== "" && (
        <span className="cds--label-description" style={{ fontSize: "0.75rem", wordBreak: "break-all" }}>
          Stored: {String(value)} ({format})
        </span>
      )}
    </Stack>
  );
}
