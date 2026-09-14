import {
  Add,
  ArrowDown,
  Checkmark,
  Close,
  Copy,
  Document,
  Download,
  Menu,
  Moon,
  Send,
  Stop,
  Sun,
  Warning,
} from "@carbon/icons-react";

/* White-label chat icons — Carbon (the platform's professional set). Only the
   icons render here; no Carbon styling/CSS leaks into the public page. Components
   keep chat-local names so the UI reads consistently and swaps are one import. */

type IconProps = { size?: number; color?: string; className?: string };

export const IconSend = (p: IconProps) => <Send size={p.size} color={p.color} className={p.className} />;
export const IconStop = (p: IconProps) => <Stop size={p.size} color={p.color} className={p.className} />;
export const IconCopy = (p: IconProps) => <Copy size={p.size} color={p.color} className={p.className} />;
export const IconCheck = (p: IconProps) => <Checkmark size={p.size} color={p.color} className={p.className} />;
export const IconWarning = (p: IconProps) => <Warning size={p.size} color={p.color} className={p.className} />;
export const IconFile = (p: IconProps) => <Document size={p.size} color={p.color} className={p.className} />;
export const IconDownload = (p: IconProps) => <Download size={p.size} color={p.color} className={p.className} />;
export const IconPlus = (p: IconProps) => <Add size={p.size} color={p.color} className={p.className} />;
export const IconX = (p: IconProps) => <Close size={p.size} color={p.color} className={p.className} />;
export const IconMenu = (p: IconProps) => <Menu size={p.size} color={p.color} className={p.className} />;
export const IconSun = (p: IconProps) => <Sun size={p.size} color={p.color} className={p.className} />;
export const IconMoon = (p: IconProps) => <Moon size={p.size} color={p.color} className={p.className} />;
export const IconArrowDown = (p: IconProps) => <ArrowDown size={p.size} color={p.color} className={p.className} />;