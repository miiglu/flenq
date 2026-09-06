import { useEffect, useState } from "react";
import { listScripts, type Script } from "~/lib/api";

/**
 * Full saved Script records (for palette rendering). Falls back to empty if the
 * API is unreachable.
 */
export function useScriptsList(refreshKey?: number): Script[] {
  const [scripts, setScripts] = useState<Script[]>([]);

  useEffect(() => {
    let active = true;
    listScripts()
      .then((rows) => {
        if (active && Array.isArray(rows)) setScripts(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [refreshKey]);

  return scripts;
}