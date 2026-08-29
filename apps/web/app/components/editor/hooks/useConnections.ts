import { useEffect, useState } from "react";
import { listConnections } from "~/lib/api";
import { CONNECTIONS, type ResolvedOptions } from "../property-renderers/options";

/**
 * Live connection options for the store/web_search `connection` dropdown.
 * Falls back to the curated defaults if the API is unreachable.
 */
export function useConnections(): ResolvedOptions {
  const [opts, setOpts] = useState<ResolvedOptions>(CONNECTIONS);

  useEffect(() => {
    let active = true;
    listConnections()
      .then((rows) => {
        if (active && Array.isArray(rows) && rows.length) {
          setOpts(rows.map((c) => ({ name: c.name, value: c.id })));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return opts;
}
