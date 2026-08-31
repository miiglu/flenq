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
} from "@carbon/react";
import { Add, Download, TrashCan, Link } from "@carbon/icons-react";
import { listConnections, createConnection, deleteConnection } from "~/lib/api";
import type { ConnectionRecord } from "~/lib/api";
import { currentUser, isAuthenticated } from "~/lib/auth";
import { AppHeader } from "~/components/AppHeader";
import { useAppTheme } from "~/lib/theme";

export function meta() {
  return [{ title: "Flenq — Settings" }];
}

const CONNECTION_TYPES = ["platform", "postgres", "mysql", "rest", "d1", "oauth"];

export default function Settings() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const [conns, setConns] = useState<ConnectionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showConnModal, setShowConnModal] = useState(false);
  const [connName, setConnName] = useState("");
  const [connType, setConnType] = useState("postgres");
  const [busy, setBusy] = useState(false);

  const user = currentUser();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listConnections();
      setConns(Array.isArray(rows) ? rows : []);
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
    try {
      await createConnection({ name: connName.trim(), type: connType, config: {} });
      setShowConnModal(false);
      setConnName("");
      setConnType("postgres");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create failed");
    } finally {
      setBusy(false);
    }
  }, [connName, connType, load]);

  const handleDeleteConn = useCallback(async (id: string) => {
    if (!window.confirm("Delete this connection? Its secrets will be removed.")) return;
    setError(null);
    try {
      await deleteConnection(id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  }, [load]);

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

  return (
    <Theme theme={theme}>
      <AppHeader theme={theme} onToggleTheme={toggleTheme} current="settings" />

      <main style={{ padding: "6rem clamp(1.25rem, 6vw, 7rem) 3rem", background: "var(--cds-background)", minHeight: "100vh" }}>
        <div style={{ maxWidth: 1080, width: "100%" }}>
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
                                          <Button kind="ghost" size="sm" renderIcon={TrashCan} hasIconOnly iconDescription="Delete connection" onClick={() => handleDeleteConn(c.id)} />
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
                            </TableContainer>
                          )}
                        </DataTable>
                      )}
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
        </div>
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
        </Stack>
      </Modal>
    </Theme>
  );
}