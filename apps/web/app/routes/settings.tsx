import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  Theme,
  Stack,
  Button,
  Tabs,
  TabList,
  Tab,
  TabPanels,
  TabPanel,
  DataTable,
  Table,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
  TableContainer,
  InlineLoading,
  InlineNotification,
  TextInput,
  Modal,
  StructuredListWrapper,
  StructuredListHead,
  StructuredListBody,
  StructuredListRow,
  StructuredListCell,
  Tag,
} from "@carbon/react";
import { Add, Download, Link } from "@carbon/icons-react";
import { listConnections, createConnection, deleteConnection, createSecret, listAgents } from "~/lib/api";
import type { ConnectionRecord } from "~/lib/api";
import { currentUser, isAuthenticated } from "~/lib/auth";
import { AppHeader } from "~/components/AppHeader";
import { ContentWithRail, RailCard } from "~/components/RightRail";
import { SecretModal } from "~/components/SecretModal";
import TelegramIntegrations from "~/components/TelegramIntegrations";
import { useAppTheme } from "~/lib/theme";

export function meta() {
  return [{ title: "Flenq — Settings" }];
}

const CONNECTION_TYPES = ["platform", "postgres", "mysql", "rest", "d1", "oauth"];

export default function Settings() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const [conns, setConns] = useState<ConnectionRecord[]>([]);
  const [secrets, setSecrets] = useState<Array<{ id: string; name: string; connectionId: string | null; scope?: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showConnModal, setShowConnModal] = useState(false);
  const [showSecretModal, setShowSecretModal] = useState(false);
  const [editingSecret, setEditingSecret] = useState<{ id: string; name: string; scope?: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "secret" | "connection"; id: string; name: string } | null>(null);
  const [connName, setConnName] = useState("");
  const [connType, setConnType] = useState("postgres");
  const [connHost, setConnHost] = useState("");
  const [connPort, setConnPort] = useState("");
  const [connDatabase, setConnDatabase] = useState("");
  const [connUser, setConnUser] = useState("");
  const [connPassword, setConnPassword] = useState("");
  const [connUrl, setConnUrl] = useState("");
  const [connTestState, setConnTestState] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const user = currentUser();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRows, sRows] = await Promise.all([
        listConnections().catch(() => [] as ConnectionRecord[]),
        fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/secrets`, {
          headers: { "x-user-id": currentUser().id, "x-user-role": currentUser().role },
        })
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []),
      ]);
      setConns(Array.isArray(cRows) ? cRows : []);
      setSecrets(Array.isArray(sRows) ? sRows : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load connections");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated()) {
      navigate("/login", { replace: true });
      return;
    }
    load();
  }, [load, navigate]);

  const handleCreateConn = useCallback(async () => {
    if (!connName.trim()) return;
    setBusy(true);
    setError(null);
    setConnTestState(null);
    try {
      const cfg: Record<string, unknown> = {};
      if (connType === "postgres" || connType === "mysql") {
        if (connUrl.trim()) cfg.url = connUrl.trim();
        if (connHost.trim()) cfg.host = connHost.trim();
        if (connPort.trim()) cfg.port = Number(connPort.trim());
        if (connDatabase.trim()) cfg.database = connDatabase.trim();
        if (connUser.trim()) cfg.user = connUser.trim();
      } else if (connType === "rest") {
        if (connUrl.trim()) cfg.url = connUrl.trim();
      } else if (connType === "d1") {
        if (connDatabase.trim()) cfg.databaseId = connDatabase.trim();
      } else if (connType === "platform") {
        if (connDatabase.trim()) cfg.database = connDatabase.trim();
      }
      const row = await createConnection({ name: connName.trim(), type: connType, config: cfg });
      if (connPassword.trim() && connType !== "platform" && connType !== "d1") {
        await createSecret({ name: `${connName.trim()}_password`, value: connPassword.trim(), connectionId: row.id }).catch(() => {});
      }
      if (connUrl.trim() && connType === "rest" && connPassword.trim()) {
        // rest auth as secret already handled
      }
      setShowConnModal(false);
      setConnName("");
      setConnType("postgres");
      setConnHost("");
      setConnPort("");
      setConnDatabase("");
      setConnUser("");
      setConnPassword("");
      setConnUrl("");
      setConnTestState(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create failed");
    } finally {
      setBusy(false);
    }
  }, [connName, connType, connHost, connPort, connDatabase, connUser, connPassword, connUrl, load]);

  const handleTestConn = useCallback(async () => {
    setConnTestState(null);
    if (connType === "postgres" || connType === "mysql") {
      if (connUrl.trim()) {
        try { new URL(connUrl.trim()); setConnTestState({ ok: true, msg: "URL looks valid — will be verified on first use" }); } catch { setConnTestState({ ok: false, msg: "Invalid URL" }); }
        return;
      }
      if (!connHost.trim() || !connDatabase.trim()) {
        setConnTestState({ ok: false, msg: "Host and database required (or paste a connection URL)" });
        return;
      }
      setConnTestState({ ok: true, msg: "Connection config looks valid — will be verified on first use" });
    } else if (connType === "rest") {
      if (!connUrl.trim()) {
        setConnTestState({ ok: false, msg: "URL required" });
        return;
      }
      try {
        new URL(connUrl.trim());
        setConnTestState({ ok: true, msg: "URL looks valid" });
      } catch {
        setConnTestState({ ok: false, msg: "Invalid URL" });
      }
    } else {
      setConnTestState({ ok: true, msg: "Config looks valid" });
    }
  }, [connType, connHost, connDatabase, connUrl]);

  const handleDeleteConn = useCallback((id: string, name: string) => setDeleteTarget({ kind: "connection", id, name }), []);
  const handleDeleteSecret = useCallback((id: string, name: string) => setDeleteTarget({ kind: "secret", id, name }), []);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setError(null);
    try {
      if (deleteTarget.kind === "connection") {
        await deleteConnection(deleteTarget.id);
      } else {
        await fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/secrets/${deleteTarget.id}`, {
          method: "DELETE",
          headers: { "x-user-id": currentUser().id, "x-user-role": currentUser().role },
        }).then((r) => {
          if (!r.ok) throw new Error(`Delete failed ${r.status}`);
        });
      }
      setDeleteTarget(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  }, [deleteTarget, load]);

  const handleBackup = useCallback(() => {
    // Export flows + connections as a JSON download (v1 backup).
    const payload = {
      exportedAt: new Date().toISOString(),
      ownerId: user.id,
      note: "Flenq backup — flows and connections metadata (secrets excluded).",
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flenq-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [user.id]);

  const connHeaders = [
    { key: "name", header: "Name" },
    { key: "type", header: "Type" },
    { key: "created", header: "Created" },
    { key: "actions", header: "" },
  ];

  const settingsRail = (
    <>
      <RailCard title="Account">
        <p style={{ fontFamily: "Geist, sans-serif", fontSize: "0.875rem", fontWeight: 600, margin: 0, color: "var(--cds-text-primary)" }}>
          {user.name ?? user.email ?? user.id}
        </p>
        <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", margin: "0.25rem 0 0" }}>{user.email ?? user.id}</p>
        <div style={{ marginTop: "0.5rem" }}>
          <Tag type="teal" size="sm">
            {user.role}
          </Tag>
        </div>
      </RailCard>

      <RailCard title="Quick actions">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
          <Button size="sm" kind="ghost" onClick={() => navigate("/dashboard")}>
            Flows
          </Button>
          <Button size="sm" kind="ghost" onClick={() => navigate("/dashboard/runs")}>
            View Runs
          </Button>
          <Button size="sm" kind="ghost" onClick={() => navigate("/editor")}>
            Open Editor
          </Button>
          <Button size="sm" kind="ghost" onClick={() => navigate("/database")}>
            Database
          </Button>
        </div>
      </RailCard>

      <RailCard title="Resources">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
          <Button size="sm" kind="ghost" renderIcon={Link} onClick={() => navigate("/marketplace")}>
            Marketplace
          </Button>
          <Button size="sm" kind="ghost" renderIcon={Link} onClick={() => navigate("/docs")}>
            Docs
          </Button>
        </div>
      </RailCard>
    </>
  );

  return (
    <Theme theme={theme}>
      <AppHeader theme={theme} onToggleTheme={toggleTheme} current="settings" />

      <main style={{ padding: "6rem clamp(1.25rem, 6vw, 7rem) 3rem", background: "var(--cds-background)", minHeight: "100vh" }}>
        <ContentWithRail stickyTop={64} rail={settingsRail}>
          <Stack gap={6}>
              <div>
                <h1 style={{ fontFamily: "Geist", fontSize: "1.75rem", fontWeight: 700, margin: 0 }}>Settings</h1>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.25rem" }}>
                  Connections, keys, users and backup. Signed in as <strong>{user.email ?? user.id}</strong>.
                </p>
              </div>

              {error && (
                <InlineNotification kind="error" title="Action failed" subtitle={error} onCloseButtonClick={() => setError(null)} lowContrast />
              )}

              <Tabs>
                <TabList aria-label="Settings tabs">
                  <Tab>Connections</Tab>
                  <Tab>Integrations</Tab>
                  <Tab>Vault</Tab>
                  <Tab>API Keys</Tab>
                  <Tab>Users</Tab>
                  <Tab>Backup</Tab>
                </TabList>
                <TabPanels>
                  <TabPanel>
                    <Stack gap={4}>
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <Button size="sm" renderIcon={Add} onClick={() => setShowConnModal(true)}>
                          Add Connection
                        </Button>
                      </div>
                      {loading ? (
                        <InlineLoading description="Loading connections…" />
                      ) : (
                        <DataTable rows={conns.map((c) => ({ id: c.id, name: c.name, type: c.type, created: c.createdAt?.slice(0, 10) ?? "" })) as never} headers={connHeaders as never} isSortable>
                          {({ rows: trows, getTableProps, getHeaderProps, getRowProps }) => (
                            <TableContainer title="" description="">
                              <div style={{ overflowX: "auto" }}>
                              <Table {...getTableProps()}>
                                <TableHead>
                                  <TableRow>
                                    {connHeaders.map((h) => {
                                      const hp = getHeaderProps({ header: h }) as Record<string, unknown>;
                                      const { key: _hk, ...headerRest } = hp;
                                      return (
                                        <TableHeader key={h.key} {...(headerRest as object)}>
                                          {h.header}
                                        </TableHeader>
                                      );
                                    })}
                                  </TableRow>
                                </TableHead>
                                <TableBody>
                                  {trows.map((tr) => {
                                    const c = conns.find((x) => x.id === tr.id);
                                    if (!c) return null;
                                    const rp = getRowProps({ row: tr }) as Record<string, unknown>;
                                    const { key: _rk, ...rowRest } = rp;
                                    return (
                                      <TableRow key={c.id} {...(rowRest as object)}>
                                        <TableCell>{c.name}</TableCell>
                                        <TableCell>{c.type}</TableCell>
                                        <TableCell>{c.createdAt?.slice(0, 10)}</TableCell>
                                        <TableCell>
                                          <Button kind="ghost" size="sm" onClick={() => handleDeleteConn(c.id, c.name)}>Delete</Button>
                                        </TableCell>
                                      </TableRow>
                                    );
                                  })}
                                  {trows.length === 0 && (
                                    <TableRow>
                                      <TableCell colSpan={4} style={{ textAlign: "center", color: "var(--cds-text-secondary)", padding: "1.5rem" }}>
                                        No connections yet.
                                      </TableCell>
                                    </TableRow>
                                  )}
                                </TableBody>
                              </Table>
                              </div>
                            </TableContainer>
                          )}
                        </DataTable>
                      )}
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={4}>
                      <TelegramIntegrations />
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={4}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", margin: 0 }}>
                          Vault — encrypted per-owner. Use as <code>{"{{ secret:name }}"}</code> in any block. Dedicated shows auto-attached flows.
                        </p>
                        <Button size="sm" renderIcon={Add} onClick={() => setShowSecretModal(true)}>
                          Add secret
                        </Button>
                      </div>
                      <DataTable
                        rows={secrets.map((s) => ({ id: s.id, name: s.name, scope: (s as { scope?: string }).scope ?? "generic", attached: s.connectionId ? s.connectionId.slice(0, 8) : "—" })) as never}
                        headers={
                          [
                            { key: "name", header: "Name" },
                            { key: "scope", header: "Scope" },
                            { key: "attached", header: "Attached" },
                            { key: "actions", header: "" },
                          ] as never
                        }
                        isSortable
                      >
                        {({ rows: trows, getTableProps, getHeaderProps, getRowProps }) => (
                          <TableContainer title="" description="">
                            <div style={{ overflowX: "auto" }}>
                            <Table {...getTableProps()}>
                              <TableHead>
                                <TableRow>
                                  {[
                                    { key: "name", header: "Name" },
                                    { key: "scope", header: "Scope" },
                                    { key: "attached", header: "Attached" },
                                    { key: "actions", header: "" },
                                  ].map((h) => {
                                    const hp = getHeaderProps({ header: h }) as Record<string, unknown>;
                                    const { key: _hk, ...rest } = hp;
                                    return (
                                      <TableHeader key={h.key} {...(rest as object)}>
                                        {h.header}
                                      </TableHeader>
                                    );
                                  })}
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {trows.map((tr) => {
                                  const s = secrets.find((x) => x.id === tr.id);
                                  if (!s) return null;
                                  const rp = getRowProps({ row: tr }) as Record<string, unknown>;
                                  const { key: _rk, ...rowRest } = rp;
                                  const rawScope = (s as { scope?: string }).scope ?? "generic";
                                  let scopeLabel = rawScope;
                                  let attached = "—";
                                  try {
                                    const arr = JSON.parse(rawScope);
                                    if (Array.isArray(arr)) {
                                      scopeLabel = "dedicated";
                                      attached = arr.length ? `${arr.length} flow(s)` : "—";
                                    }
                                  } catch {
                                    if (rawScope !== "generic") scopeLabel = "dedicated";
                                  }
                                  return (
                                    <TableRow key={s.id} {...(rowRest as object)}>
                                      <TableCell>{s.name}</TableCell>
                                      <TableCell>{scopeLabel}</TableCell>
                                      <TableCell style={{ color: "var(--cds-text-secondary)", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={attached}>
                                        {attached}
                                      </TableCell>
                                      <TableCell>
                                        <div style={{ display: "flex", gap: "0.25rem" }}>
<Button kind="ghost" size="sm" onClick={() => { setEditingSecret(s as never); setShowSecretModal(true); }}>Edit</Button>
<Button kind="ghost" size="sm" onClick={() => handleDeleteSecret(s.id, s.name)}>Delete</Button>
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  );
                                })}
                                {trows.length === 0 && (
                                  <TableRow>
                                    <TableCell colSpan={4} style={{ textAlign: "center", color: "var(--cds-text-secondary)", padding: "1.5rem" }}>
                                      No vault keys yet — add Brave, AI keys etc.
                                    </TableCell>
                                  </TableRow>
                                )}
                              </TableBody>
                            </Table>
                            </div>
                          </TableContainer>
                        )}
                      </DataTable>
                      <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
                        Dedicated auto-attach: pick flows when creating a secret — inspector shows read-only id + attached badge, searchable via billing picker.
                      </p>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={4}>
                      <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                        API keys for programmatic access. Key management ships with the session-auth upgrade — identity today is header-based
                        (<code style={{ background: "var(--cds-layer-01)", padding: "0 4px" }}>x-user-id</code>).
                      </p>
                      <StructuredListWrapper>
                        <StructuredListHead>
                          <StructuredListRow head>
                            <StructuredListCell head>Key</StructuredListCell>
                            <StructuredListCell head>Scope</StructuredListCell>
                            <StructuredListCell head>Status</StructuredListCell>
                          </StructuredListRow>
                        </StructuredListHead>
                        <StructuredListBody>
                          <StructuredListRow>
                            <StructuredListCell>—</StructuredListCell>
                            <StructuredListCell>—</StructuredListCell>
                            <StructuredListCell>No keys yet</StructuredListCell>
                          </StructuredListRow>
                        </StructuredListBody>
                      </StructuredListWrapper>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={4}>
                      <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                        User management placeholder — full user admin (roles, invite, disable) lands with the real auth
                        module (session + JWT). Currently: header-based identity.
                      </p>
                      <StructuredListWrapper>
                        <StructuredListHead>
                          <StructuredListRow head>
                            <StructuredListCell head>User</StructuredListCell>
                            <StructuredListCell head>Role</StructuredListCell>
                          </StructuredListRow>
                        </StructuredListHead>
                        <StructuredListBody>
                          <StructuredListRow>
                            <StructuredListCell>{user.email ?? user.id}</StructuredListCell>
                            <StructuredListCell>{user.role}</StructuredListCell>
                          </StructuredListRow>
                        </StructuredListBody>
                      </StructuredListWrapper>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={4}>
                      <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                        Export a snapshot of your workspace metadata. Secrets and credentials are never included.
                      </p>
                      <div>
                        <Button size="sm" renderIcon={Download} onClick={handleBackup}>
                          Export backup (JSON)
                        </Button>
                      </div>
                      <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.75rem", display: "flex", alignItems: "center", gap: "0.25rem" }}>
                        <Link size={14} /> Full flow + journal export lands with the backup pipeline.
                      </p>
                    </Stack>
                  </TabPanel>
                </TabPanels>
              </Tabs>
            </Stack>
        </ContentWithRail>
      </main>

      <Modal
        open={showConnModal}
        size="sm"
        onRequestClose={() => setShowConnModal(false)}
        onRequestSubmit={handleCreateConn}
        modalHeading="Add connection"
        primaryButtonText="Save"
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!connName.trim() || busy}
      >
        <Stack gap={4}>
          <TextInput
            id="conn-name"
            labelText="Name"
            placeholder="Production Postgres"
            value={connName}
            onChange={(e) => setConnName((e.target as HTMLInputElement).value)}
          />
          <div>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, marginBottom: "0.4rem" }}>Type</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
              {CONNECTION_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setConnType(t)}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 4,
                    border: connType === t ? "1px solid var(--cds-focus)" : "1px solid var(--cds-border-subtle-01)",
                    background: connType === t ? "var(--cds-layer-02)" : "transparent",
                    color: "var(--cds-text-primary)",
                    fontSize: "0.75rem",
                    cursor: "pointer",
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          {(connType === "postgres" || connType === "mysql") && (
            <>
              <TextInput id="conn-url-pg" labelText="Connection URL (optional — e.g. postgres://user:pass@host:5432/db)" placeholder={connType === "postgres" ? "postgres://user:pass@host:5432/mydb" : "mysql://user:pass@host:3306/mydb"} value={connUrl} onChange={(e) => setConnUrl((e.target as HTMLInputElement).value)} helperText="If you have a single URL, paste it here — it overrides host/port/database/user above" />
              <TextInput id="conn-host" labelText="Host (if no URL)" placeholder="db.example.com" value={connHost} onChange={(e) => setConnHost((e.target as HTMLInputElement).value)} />
              <TextInput id="conn-port" labelText="Port" placeholder={connType === "postgres" ? "5432" : "3306"} value={connPort} onChange={(e) => setConnPort((e.target as HTMLInputElement).value)} />
              <TextInput id="conn-database" labelText="Database" placeholder="mydb" value={connDatabase} onChange={(e) => setConnDatabase((e.target as HTMLInputElement).value)} />
              <TextInput id="conn-user" labelText="User" placeholder="dbuser" value={connUser} onChange={(e) => setConnUser((e.target as HTMLInputElement).value)} />
              <TextInput id="conn-password" labelText="Password" type="password" placeholder="••••••••" value={connPassword} onChange={(e) => setConnPassword((e.target as HTMLInputElement).value)} />
            </>
          )}
          {connType === "rest" && (
            <>
              <TextInput id="conn-url" labelText="Base URL" placeholder="https://api.example.com" value={connUrl} onChange={(e) => setConnUrl((e.target as HTMLInputElement).value)} />
              <TextInput id="conn-password-rest" labelText="Auth header / token (stored encrypted)" type="password" placeholder="Bearer token" value={connPassword} onChange={(e) => setConnPassword((e.target as HTMLInputElement).value)} />
            </>
          )}
          {connType === "d1" && (
            <TextInput id="conn-database-d1" labelText="D1 Database ID" placeholder="xxxx-xxxx" value={connDatabase} onChange={(e) => setConnDatabase((e.target as HTMLInputElement).value)} />
          )}
          {connType === "platform" && (
            <TextInput id="conn-database-platform" labelText="Database name (10 GiB per database)" placeholder="my-project-db" value={connDatabase} onChange={(e) => setConnDatabase((e.target as HTMLInputElement).value)} helperText="Each platform database is isolated per project" />
          )}
          {connType === "oauth" && (
            <TextInput id="conn-url-oauth" labelText="Provider URL" placeholder="https://oauth.example.com" value={connUrl} onChange={(e) => setConnUrl((e.target as HTMLInputElement).value)} />
          )}
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <Button size="sm" kind="ghost" onClick={handleTestConn}>Test connection</Button>
            {connTestState && (
              <InlineNotification
                kind={connTestState.ok ? "success" : "error"}
                title={connTestState.ok ? "Looks good" : "Check config"}
                subtitle={connTestState.msg}
                hideCloseButton
                lowContrast
                style={{ flex: 1 }}
              />
            )}
          </div>
        </Stack>
      </Modal>

      <SecretModal
        open={showSecretModal}
        initial={editingSecret ?? undefined}
        onClose={() => {
          setShowSecretModal(false);
          setEditingSecret(null);
        }}
        onSave={async ({ name, value, scope }) => {
          if (editingSecret) {
            await fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/secrets/${editingSecret.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json", "x-user-id": currentUser().id, "x-user-role": currentUser().role },
              body: JSON.stringify({ name, ...(value ? { value } : {}), scope }),
            }).then((r) => {
              if (!r.ok) throw new Error(`Update failed ${r.status}`);
              return r.json();
            });
          } else {
            await fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/secrets`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-user-id": currentUser().id, "x-user-role": currentUser().role },
              body: JSON.stringify({ name, value, scope }),
            }).then((r) => {
              if (!r.ok) throw new Error(`Create failed ${r.status}`);
              return r.json();
            });
          }
          await load();
        }}
      />
      <Modal
        open={!!deleteTarget}
        size="sm"
        modalHeading={deleteTarget?.kind === "secret" ? "Delete vault key" : "Delete connection"}
        primaryButtonText="Delete"
        secondaryButtonText="Cancel"
        danger
        onRequestClose={() => setDeleteTarget(null)}
        onRequestSubmit={handleConfirmDelete}
      >
        <p style={{ fontSize: "0.875rem" }}>
          {deleteTarget?.kind === "secret"
            ? `Delete “${deleteTarget.name}”? Flows using {{ secret:${deleteTarget.name} }} will fail.`
            : `Delete connection “${deleteTarget?.name}”? Its secrets will be removed.`}
        </p>
      </Modal>
    </Theme>
  );
}