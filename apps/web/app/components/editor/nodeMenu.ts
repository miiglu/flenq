import { createContext } from "react";

/** Lets a node request the canvas to open its context menu (right-click / kebab). */
export interface NodeMenuApi {
  open: (nodeId: string, x: number, y: number) => void;
}

export const NodeMenuContext = createContext<NodeMenuApi>({ open: () => {} });
