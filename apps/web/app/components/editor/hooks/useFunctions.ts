import { useEffect, useState } from "react";
import { listFunctions, type UserFlow } from "~/lib/api";
import { type ResolvedOptions } from "../property-renderers/options";

/**
 * Live function options for dropdowns (custom block `subFlow`, agent callable tools).
 * Falls back to empty if the API is unreachable.
 */
export function useFunctions(kind?: "custom_block" | "callable"): ResolvedOptions {
  const [opts, setOpts] = useState<ResolvedOptions>([]);

  useEffect(() => {
    let active = true;
    listFunctions(kind)
      .then((rows) => {
        if (active && Array.isArray(rows) && rows.length) {
          setOpts(rows.map((f) => ({ name: f.name, value: f.id })));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [kind]);

  return opts;
}

/**
 * Returns full UserFlow records (for palette rendering with name/kind/icon).
 */
export function useFunctionsList(kind?: "custom_block" | "callable", refreshKey?: number): UserFlow[] {
  const [flows, setFlows] = useState<UserFlow[]>([]);

  useEffect(() => {
    let active = true;
    listFunctions(kind)
      .then((rows) => {
        if (active && Array.isArray(rows)) setFlows(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [kind, refreshKey]);

  return flows;
}
