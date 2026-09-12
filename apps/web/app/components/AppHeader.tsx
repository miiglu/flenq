import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  Header,
  HeaderName,
  HeaderNavigation,
  HeaderMenuItem,
  HeaderGlobalBar,
  HeaderGlobalAction,
  Menu,
  MenuItem,
  Tag,
} from "@carbon/react";
import { Sun, Moon, UserAvatar, Settings, Logout } from "@carbon/icons-react";
import { currentUser, signOut } from "~/lib/auth";
import type { AppTheme } from "~/lib/theme";

/** Theme toggle global action (shared by dashboard/settings/editor headers). */
export function ThemeToggle({ theme, onToggle }: { theme: AppTheme; onToggle: () => void }) {
  return (
    <HeaderGlobalAction aria-label="Toggle theme" tooltipAlignment="end" onClick={onToggle}>
      {theme === "white" ? <Moon size={20} /> : <Sun size={20} />}
    </HeaderGlobalAction>
  );
}

/**
 * Profile menu — Carbon-native: HeaderGlobalAction with the UserAvatar icon
 * opens a Carbon Menu (MenuItem rows) with a Carbon-styled user header
 * (name/email via Text, role as a Carbon Tag). Menu anchors under the button
 * via explicit viewport coordinates (Carbon Menu `target` refs are unreliable
 * inside HeaderGlobalAction).
 */
export function ProfileMenu() {
  const navigate = useNavigate();
  const user = currentUser();
  const display = user.email ?? user.name ?? user.id;
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const openMenu = () => {
    const el = document.querySelector('[aria-label="Account"]') as HTMLElement | null;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({ x: rect.right, y: rect.bottom });
    }
    setOpen(true);
  };

  const handleSignOut = () => {
    setOpen(false);
    signOut();
    navigate("/login", { replace: true });
  };

  return (
    <>
      <HeaderGlobalAction aria-label="Account" tooltipAlignment="end" onClick={openMenu}>
        <UserAvatar size={20} />
      </HeaderGlobalAction>
      <Menu label="Account menu" open={open} onClose={() => setOpen(false)} x={pos.x} y={pos.y} menuAlignment="end" size="sm">
        <div
          style={{
            padding: "0.75rem 1rem",
            borderBottom: "1px solid var(--cds-border-subtle-01)",
            minWidth: 220,
          }}
        >
          <span style={{ fontSize: "0.8125rem", fontWeight: 600, fontFamily: "Geist", color: "var(--cds-text-primary)" }}>
            {user.name ?? display}
          </span>
          <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", marginTop: "0.15rem" }}>{user.email ?? user.id}</span>
          <Tag type="teal" size="sm" style={{ marginTop: "0.4rem" }}>
            {user.role}
          </Tag>
        </div>
        <MenuItem
          label="Settings"
          renderIcon={Settings}
          onClick={() => {
            setOpen(false);
            navigate("/settings");
          }}
        />
        <MenuItem label="Sign out" renderIcon={Logout} onClick={handleSignOut} />
      </Menu>
    </>
  );
}

/**
 * Shared app shell header: brand + primary nav (left), theme toggle + profile
 * menu (right). Theme uses the same `flenq-theme` localStorage key +
 * `data-carbon-theme` attribute as the editor.
 */
export function AppHeader({
  theme,
  onToggleTheme,
  current,
}: {
  theme: AppTheme;
  onToggleTheme: () => void;
  current: "flows" | "editor" | "settings" | "database";
}) {
  return (
    <Header aria-label="Flenq">
      <HeaderName href="/dashboard" prefix="">
        Flenq
      </HeaderName>
      <HeaderNavigation aria-label="Main">
        <HeaderMenuItem href="/dashboard" isCurrentPage={current === "flows"}>
          Flows
        </HeaderMenuItem>
        <HeaderMenuItem href="/editor" isCurrentPage={current === "editor"}>
          Editor
        </HeaderMenuItem>
        <HeaderMenuItem href="/database" isCurrentPage={current === "database"}>
          Database
        </HeaderMenuItem>
        <HeaderMenuItem href="/settings" isCurrentPage={current === "settings"}>
          Settings
        </HeaderMenuItem>
      </HeaderNavigation>
      <HeaderGlobalBar>
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        <ProfileMenu />
      </HeaderGlobalBar>
    </Header>
  );
}