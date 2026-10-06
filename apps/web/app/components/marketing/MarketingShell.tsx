import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import {
  Theme,
  Header,
  HeaderName,
  HeaderNavigation,
  HeaderMenuItem,
  HeaderGlobalBar,
  Grid,
  Column,
  Section,
  Stack,
  Button,
  Heading,
  Link as CarbonLink,
} from "@carbon/react";
import { Sun, Moon, Menu, Close, ArrowRight } from "@carbon/icons-react";
import { isAuthenticated } from "~/lib/auth";
import { useAppTheme } from "~/lib/theme";

/** Site-wide marketing nav. Kept here so every page (not just the landing)
 *  stays consistent and the marketplace stays one click from anywhere. */
/** Centered card row. Carbon's column `start` collapses the span (the
 *  `grid-column: span N` rule loses to `grid-column-start`), so rows built that
 *  way render as narrow cards pinned left with dead space on the right. This
 *  container centres and distributes cards on its own. */
export function CardRow({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
        gap: "1rem",
        maxWidth: "99rem",
        margin: "0 auto",
        paddingInline: "var(--flenq-gutter)",
      }}
    >
      {children}
    </div>
  );
}

export const SITE_LINKS = [
  { href: "/marketplace", label: "Marketplace" },
  { href: "/pricing", label: "Pricing" },
  { href: "/learn", label: "Learn" },
  { href: "/docs", label: "Docs" },
  { href: "/use-cases", label: "Use cases" },
  { href: "/company", label: "Company" },
];

/** Pill switch for light/dark, shared by every public page header. */
export function ThemeToggle({ theme, onToggle }: { theme: "white" | "g100"; onToggle: () => void }) {
  const isDark = theme === "g100";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Light theme" : "Dark theme"}
      className={`flenq-theme-switch${isDark ? " is-dark" : ""}`}
      onClick={onToggle}
    >
      <span className="flenq-theme-switch__knob" aria-hidden="true" />
      <span className={`flenq-theme-switch__icon${!isDark ? " is-active" : ""}`} aria-hidden="true">
        <Sun size={14} />
      </span>
      <span className={`flenq-theme-switch__icon${isDark ? " is-active" : ""}`} aria-hidden="true">
        <Moon size={14} />
      </span>
    </button>
  );
}

export function MarketingShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const authed = isAuthenticated();
  const [navOpen, setNavOpen] = useState(false);

  return (
    <Theme theme={theme}>
      <Header aria-label="Flenq">
        <button
          className="flenq-nav-toggle"
          aria-label={navOpen ? "Close menu" : "Open menu"}
          aria-expanded={navOpen}
          onClick={() => setNavOpen((v) => !v)}
        >
          {navOpen ? <Close size={20} /> : <Menu size={20} />}
        </button>
        <HeaderName href="/" prefix="">
          Flenq
        </HeaderName>
        <HeaderNavigation aria-label="Main">
          {SITE_LINKS.map((l) => (
            <HeaderMenuItem key={l.href} href={l.href}>
              {l.label}
            </HeaderMenuItem>
          ))}
        </HeaderNavigation>
        <HeaderGlobalBar>
          <div className="flenq-header-actions">
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <Button
              size="sm"
              kind="tertiary"
              onClick={() => navigate(authed ? "/dashboard" : "/login")}
            >
              {authed ? "Dashboard" : "Sign in"}
            </Button>
          </div>
        </HeaderGlobalBar>
      </Header>

      {navOpen && (
        <nav aria-label="Mobile" className="flenq-nav-panel">
          {[{ href: "/", label: "Home" }, ...SITE_LINKS].map((l) => (
            <a key={l.href} href={l.href} onClick={() => setNavOpen(false)}>
              {l.label}
            </a>
          ))}
        </nav>
      )}

      {children}

      <footer style={{ borderTop: "1px solid var(--cds-border-subtle-01)", padding: "2.5rem 0" }}>
        <Grid>
          <Column sm={2} md={4} lg={4}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Product</Heading>
            <Stack gap={3}>
              <CarbonLink href="/dashboard">Dashboard</CarbonLink>
              <CarbonLink href="/editor">Editor</CarbonLink>
              <CarbonLink href="/marketplace">Marketplace</CarbonLink>
              <CarbonLink href="/pricing">Pricing</CarbonLink>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={4}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Learn</Heading>
            <Stack gap={3}>
              <CarbonLink href="/learn">Automation School</CarbonLink>
              <CarbonLink href="/docs">Documentation</CarbonLink>
              <CarbonLink href="/use-cases">Use cases</CarbonLink>
              <CarbonLink href="/marketplace">Blueprints</CarbonLink>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={4}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Company</Heading>
            <Stack gap={3}>
              <CarbonLink href="/company">About</CarbonLink>
              <CarbonLink href="/security">Security</CarbonLink>
              <CarbonLink href="/login">Sign in</CarbonLink>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={4}>
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem", lineHeight: 1.6, margin: 0 }}>
              © 2026 Flenq
              <br />
              Runs on durable workflows that resume after deploys and crashes.
            </p>
            <img
              src="/cloudflare-logo.svg"
              alt="Cloudflare"
              height={26}
              loading="lazy"
              style={{ height: 26, width: "auto", display: "block", marginTop: "1rem" }}
            />
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem", margin: "0.4rem 0 0" }}>
              Built on Cloudflare by{" "}
              <a href="https://labs.miiglu.com" target="_blank" rel="noreferrer" style={{ color: "inherit" }}>
                Miiglu Labs
              </a>
            </p>
          </Column>
        </Grid>
      </footer>
    </Theme>
  );
}

/** Shared hero block so every marketing page opens the same way. */
export function PageHero({
  eyebrow,
  title,
  body,
  children,
}: {
  eyebrow?: string;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <Section
      style={{
        paddingTop: "5rem",
        paddingBottom: "3rem",
        background: "radial-gradient(70% 55% at 50% 0%, rgba(20,184,166,0.14), transparent 70%)",
      }}
    >
      <Grid>
        <Column sm={4} md={8} lg={14} style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
          {eyebrow && (
            <span
              style={{
                fontSize: "0.75rem",
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--cds-text-secondary)",
              }}
            >
              {eyebrow}
            </span>
          )}
          <Heading style={{ fontSize: "clamp(2rem, 4.5vw, 3.2rem)", fontWeight: 800, lineHeight: 1.1, maxWidth: 820 }}>
            {title}
          </Heading>
          <p style={{ fontSize: "1.05rem", color: "var(--cds-text-secondary)", maxWidth: 680, lineHeight: 1.65, margin: 0 }}>
            {body}
          </p>
          {children}
        </Column>
      </Grid>
    </Section>
  );
}

/** Standard bottom-of-page conversion block. */
export function CtaBand({ title, body }: { title: string; body: string }) {
  const navigate = useNavigate();
  const authed = isAuthenticated();
  return (
    <Section
      style={{
        background: "linear-gradient(135deg, #0d9488 0%, #0f766e 55%, #134e4a 100%)",
        textAlign: "center",
        paddingTop: "4.5rem",
        paddingBottom: "4.5rem",
      }}
    >
      <Grid>
        <Column sm={4} md={8} lg={16}>
          <Stack gap={6}>
            <Heading style={{ fontSize: "clamp(1.6rem, 3.6vw, 2.4rem)", fontWeight: 800, color: "#ffffff" }}>
              {title}
            </Heading>
            <p style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.05rem", margin: 0 }}>{body}</p>
            <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
              <Button
                size="lg"
                renderIcon={ArrowRight}
                onClick={() => navigate(authed ? "/dashboard" : "/login")}
                style={{ background: "#ffffff", color: "#134e4a", border: "1px solid #ffffff" }}
              >
                {authed ? "Go to dashboard" : "Start building free"}
              </Button>
              <Button
                size="lg"
                kind="secondary"
                onClick={() => navigate("/marketplace")}
                style={{ background: "transparent", color: "#ffffff", border: "1px solid rgba(255,255,255,0.6)" }}
              >
                Browse blueprints
              </Button>
            </div>
          </Stack>
        </Column>
      </Grid>
    </Section>
  );
}

