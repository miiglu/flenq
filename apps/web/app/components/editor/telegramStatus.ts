/**
 * Flow-level Telegram connection state for the editor canvas + inspector.
 * Provided by the editor (from the user's bot list, matched on this flow id);
 * BaseNode consumes it to draw the connected dot on telegram blocks.
 */
import { createContext, useContext } from "react";

export interface TelegramStatusValue {
  connected: boolean;
  botUsername: string | null;
}

export const TelegramStatusContext = createContext<TelegramStatusValue>({
  connected: false,
  botUsername: null,
});

export const useTelegramStatus = () => useContext(TelegramStatusContext);
