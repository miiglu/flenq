import { useCallback, useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Button,
  InlineNotification,
  InlineLoading,
  Modal,
  Search,
  Select,
  SelectItem,
  Tag,
  TextInput,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@carbon/react";
import { Add, Link as LinkIcon, Mobile, EmailNew } from "@carbon/icons-react";
import { TelegramBrand } from "~/components/TelegramBrand";
import { WhatsAppBrand } from "~/components/WhatsAppBrand";
import { GmailBrand } from "~/components/GmailBrand";
import {
  listTelegramIntegrations,
  createTelegramIntegration,
  connectTelegramIntegration,
  installTelegramWebhook,
  getTelegramWebhookStatus,
  testTelegramIntegration,
  deleteTelegramIntegration,
  listAgents,
} from "~/lib/api";
import type { TelegramBotView, AgentRecord } from "~/lib/api";

type Notice = { kind: "error" | "success"; msg: string } | null;

const label: CSSProperties = {
  fontSize: "0.7rem",
  fontWeight: 600,
  color: "var(--cds-text-secondary)",
  textTransform: "uppercase",
  letterSpacing: "0.02em",
  margin: 0,
};

const catLabel: CSSProperties = {
  fontSize: "0.68rem",
  fontWeight: 700,
  color: "var(--cds-text-secondary)",
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  margin: "1rem 0 0.35rem",
};

function pill(kind: "success" | "warning", text: string) {
  const s = kind === "success" ? "success" : "warning";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.3rem",
        fontSize: "0.68rem",
        padding: "2px 8px",
        borderRadius: 999,
        whiteSpace: "nowrap",
        background: `var(--cds-support-${s}-10)`,
        color: `var(--cds-support-${s}-01)`,
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: `var(--cds-support-${s}-01)` }} />
      {text}
    </span>
  );
}

type WebhookState = { installed: boolean; lastError?: string; pending?: number } | undefined;

/**
 * Connector registry — the sidebar's source of truth. Adding a channel means
 * adding one entry here: category membership, identity, availability, and its
 * setup steps. The connections table + status badges in the detail panel are
 * generic and adapt automatically.
 */
type ConnectorSpec = {
  id: string;
  name: string;
  description: string;
  category: string;
  steps: string[];
  icon: ReactNode;
  available: boolean;
};

const connectorCatalog: ConnectorSpec[] = [
  {
    id: "telegram",
    name: "Telegram",
    description: "Answer customers from a bot you create with @BotFather.",
    category: "Messaging",
    icon: <TelegramBrand size={20} />,
    available: true,
    steps: [
      "Create a bot: open @BotFather in Telegram, run /newbot, and copy the token it gives you.",
      "Click “Add Telegram bot”, give the bot a name, paste the token, and pick which flow answers it.",
      "Wait for the “Connected” status — the flow's reply nodes are wired to this bot automatically.",
      "Message your bot and press Start — inbound messages now route into your flow.",
      "To verify delivery without a flow, use “Send test message” with your chat id (ask @userinfobot).",
    ],
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    description: "Business messaging over the Meta Cloud API.",
    category: "Messaging",
    icon: <WhatsAppBrand size={20} />,
    available: false,
    steps: [
      "Sign up for Meta's WhatsApp Business Cloud API and capture your phone number ID + token.",
      "Soon: paste the credentials here and choose the flow that answers inbound chats.",
    ],
  },
  {
    id: "sms",
    name: "SMS",
    description: "Two-way SMS through a provider gateway.",
    category: "Messaging",
    icon: <Mobile size={20} />,
    available: false,
    steps: [
      "Sign up with a gateway provider (e.g. Twilio) and get your API credentials.",
      "Soon: choose the flow that answers inbound texts.",
    ],
  },
  {
    id: "gmail",
    name: "Gmail",
    description: "Google's email — read and send from your Gmail account.",
    category: "Google",
    icon: <GmailBrand size={20} />,
    available: false,
    steps: [
      "Authorize Flenq to read your Gmail inbox (Google OAuth).",
      "Soon: pick the flow that handles inbound mail and reply templates.",
    ],
  },
  {
    id: "email",
    name: "Email / SMTP",
    description: "Transactional mail via any SMTP provider.",
    category: "Email",
    icon: <EmailNew size={20} />,
    available: false,
    steps: [
      "Provide your SMTP host, port, user, and password/app password.",
      "Soon: choose the flow that processes inbound email.",
    ],
  },
];

function catalogGroups(catalog: ConnectorSpec[], q: string): Array<[string, ConnectorSpec[]]> {
  const wanted = q.trim().toLowerCase();
  const matches = (c: ConnectorSpec) => !wanted || c.name.toLowerCase().includes(wanted) || c.description.toLowerCase().includes(wanted) || c.category.toLowerCase().includes(wanted);
  const by = new Map<string, ConnectorSpec[]>();
  for (const c of catalog) {
    if (!matches(c)) continue;
    const arr = by.get(c.category) ?? [];
    arr.push(c);
    by.set(c.category, arr);
  }
  return [...by.entries()];
}

export default function TelegramIntegrations() {
  const [bots, setBots] = useState<TelegramBotView[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const [selected, setSelected] = useState("telegram");
  const [q, setQ] = useState("");

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newToken, setNewToken] = useState("");
  const [newAgentId, setNewAgentId] = useState("");

  const [connectId, setConnectId] = useState<string | null>(null);
  const [connectAgentId, setConnectAgentId] = useState("");

  const [testId, setTestId] = useState<string | null>(null);
  const [testChat, setTestChat] = useState("");
  const [testText, setTestText] = useState("");
  const [lastTest, setLastTest] = useState<{ id: string; msg: string } | null>(null);

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [webhooks, setWebhooks] = useState<Record<string, WebhookState>>({});

  const refreshWebhook = useCallback(async (id: string) => {
    try {
      const s = await getTelegramWebhookStatus(id);
      setWebhooks((prev) => ({ ...prev, [id]: s.ok && s.info ? { installed: !!s.info.url && s.info.url.length > 0, lastError: s.info.last_error_message, pending: s.info.pending_update_count } : undefined }));
    } catch {
      setWebhooks((prev) => ({ ...prev, [id]: undefined }));
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, a] = await Promise.all([listTelegramIntegrations(), listAgents().catch(() => [] as AgentRecord[])]);
      const list = Array.isArray(b) ? b : [];
      setBots(list);
      setAgents(Array.isArray(a) ? a : []);
      for (const bot of list) refreshWebhook(bot.id);
      setNotice(null);
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Failed to load integrations" });
    } finally {
      setLoading(false);
    }
  }, [refreshWebhook]);

  useEffect(() => {
    load();
  }, [load]);

  const agentName = (id: string | null | undefined) => {
    const agent = agents.find((a) => a.id === id);
    return agent?.name ?? null;
  };

  const handleCreate = useCallback(async () => {
    if (!newName.trim() || !newToken.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await createTelegramIntegration({
        name: newName.trim(),
        botToken: newToken.trim(),
        ...(newAgentId ? { agentId: newAgentId } : {}),
      });
      setShowCreate(false);
      setNewName("");
      setNewToken("");
      setNewAgentId("");
      await load();
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Create failed" });
    } finally {
      setBusy(false);
    }
  }, [newName, newToken, newAgentId, load]);

  const handleConnect = useCallback(async () => {
    if (!connectId || !connectAgentId) return;
    setBusy(true);
    setNotice(null);
    try {
      await connectTelegramIntegration(connectId, connectAgentId);
      refreshWebhook(connectId);
      setConnectId(null);
      setConnectAgentId("");
      setLastTest(null);
      await load();
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Connect failed" });
    } finally {
      setBusy(false);
    }
  }, [connectId, connectAgentId, load, refreshWebhook]);

  const handleInstall = useCallback(async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await installTelegramWebhook(id);
      refreshWebhook(id);
      setNotice({ kind: "success", msg: "Webhook installed — message your bot to trigger the flow." });
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Install failed" });
    } finally {
      setBusy(false);
    }
  }, [refreshWebhook]);

  const handleTest = useCallback(async () => {
    if (!testId || !testChat.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await testTelegramIntegration(testId, { sessionId: testChat.trim() }, testText.trim() || undefined);
      setLastTest({ id: testId, msg: "Test message dispatched to Telegram." });
      setTestId(null);
      setTestChat("");
      setTestText("");
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Test failed" });
    } finally {
      setBusy(false);
    }
  }, [testId, testChat, testText]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    setBusy(true);
    setNotice(null);
    try {
      await deleteTelegramIntegration(deleteId);
      setDeleteId(null);
      await load();
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Delete failed" });
    } finally {
      setBusy(false);
    }
  }, [deleteId, load]);

  if (loading) return <InlineLoading description="Loading integrations…" />;

  const active = connectorCatalog.find((c) => c.id === selected) ?? connectorCatalog[0]!;
  const connectionsFor = (spec: ConnectorSpec) => (spec.id === "telegram" ? bots : []);
  const conns = connectionsFor(active);
  const anyInstalled = bots.some((b) => webhooks[b.id]?.installed);
  const groups = catalogGroups(connectorCatalog, q);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {notice && (
        <InlineNotification kind={notice.kind} title={notice.kind === "error" ? "Action failed" : "Success"} subtitle={notice.msg} onCloseButtonClick={() => setNotice(null)} lowContrast />
      )}

      <div style={{ display: "flex", gap: "1.5rem", alignItems: "flex-start" }}>
        <aside
          style={{
            width: 250,
            flexShrink: 0,
            borderRight: "1px solid var(--cds-border-subtle-01)",
            paddingRight: "1rem",
            maxHeight: "calc(100vh - 180px)",
            overflowY: "auto",
          }}
        >
          <h3 style={{ margin: 0 }}>Integrations</h3>
          <Search
            id="integrations-search"
            size="sm"
            labelText="Search integrations"
            placeholder="Search integrations"
            value={q}
            onChange={(e) => setQ((e.target as HTMLInputElement).value)}
            style={{ marginTop: "0.75rem" }}
          />

          {groups.length === 0 && (
            <p style={{ fontSize: "0.8rem", color: "var(--cds-text-secondary)", margin: "1rem 0 0" }}>No integrations match.</p>
          )}

          {groups.map(([category, items]) => (
            <div key={category}>
              <p style={catLabel}>{category}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {items.map((c) => {
                  const count = connectionsFor(c).length;
                  const isActive = c.id === selected;
                  const dot = c.id === "telegram" && anyInstalled;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelected(c.id)}
                      disabled={!c.available}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.5rem",
                        width: "100%",
                        padding: "0.45rem 0.6rem",
                        borderRadius: 6,
                        border: "none",
                        background: isActive ? "var(--cds-layer-selected-01)" : "transparent",
                        color: "var(--cds-text-primary)",
                        cursor: c.available ? "pointer" : "not-allowed",
                        fontFamily: "inherit",
                        fontSize: "0.85rem",
                        textAlign: "left",
                        opacity: c.available ? 1 : 0.6,
                      }}
                    >
                      <span style={{ width: 7, height: 7, borderRadius: "50%", background: dot ? "var(--cds-support-success-01)" : "var(--cds-text-disabled)" }} />
                      {c.icon}
                      <span style={{ fontWeight: isActive ? 600 : 400 }}>{c.name}</span>
                      <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                        {!c.available && <Tag size="sm" type="gray">Soon</Tag>}
                        {count > 0 && <span style={{ fontSize: "0.68rem", color: "var(--cds-text-secondary)" }}>{count}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        <section style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: "50%",
                  background: "var(--cds-layer-02)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px solid var(--cds-border-subtle-01)",
                }}
              >
                {active.icon}
              </div>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <h3 style={{ margin: 0 }}>{active.name}</h3>
                  {!active.available && <Tag size="sm" type="purple">Coming soon</Tag>}
                </div>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem", margin: "0.15rem 0 0" }}>{active.description}</p>
              </div>
            </div>
            {active.available ? (
              <Button size="sm" renderIcon={Add} onClick={() => setShowCreate(true)}>
                Add Telegram bot
              </Button>
            ) : (
              <Button size="sm" disabled>
                Coming soon
              </Button>
            )}
          </div>

          <div style={{ marginTop: "1.5rem" }}>
            <p style={label}>
              Your connections{conns.length > 0 && <span style={{ opacity: 0.7 }}> · {conns.length}</span>}
            </p>
            {conns.length === 0 && (
              <div style={{ border: "1px dashed var(--cds-border-subtle-01)", borderRadius: 8, padding: "1rem 1.25rem", marginTop: "0.4rem", display: "flex", flexDirection: "column", gap: "0.5rem", alignItems: "flex-start", background: "var(--cds-layer-01)" }}>
                {active.available ? (
                  <>
                    <strong>No {active.name} bots yet</strong>
                    <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", margin: 0 }}>
                      Create a bot with @BotFather, paste its token here, and pick the flow it answers.
                    </p>
                    <Button size="sm" renderIcon={Add} onClick={() => setShowCreate(true)}>
                      Add your first {active.name} bot
                    </Button>
                  </>
                ) : (
                  <>
                    <strong>{active.name} isn't available yet</strong>
                    <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", margin: 0 }}>
                      We're wiring this connector up. Follow the setup steps below — the moment it ships, you'll configure it right here.
                    </p>
                  </>
                )}
              </div>
            )}

            {conns.length > 0 && (
              <div style={{ marginTop: "0.4rem", overflowX: "auto" }}>
                <TableContainer title="" style={{ minWidth: 880 }}>
                  <Table size="sm">
                    <TableHead>
                      <TableRow>
                        <TableHeader>Bot</TableHeader>
                        <TableHeader>Status</TableHeader>
                        <TableHeader>Webhook</TableHeader>
                        <TableHeader>Linked flow</TableHeader>
                        <TableHeader style={{ textAlign: "right" }}>Actions</TableHeader>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {conns.map((b) => {
                        const connected = b.status === "connected";
                        const wh = webhooks[b.id];
                        const installed = wh?.installed ?? false;
                        const pending = wh?.pending ?? 0;
                        return (
                          <TableRow key={b.id}>
                            <TableCell style={{ whiteSpace: "nowrap" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                                <div
                                  style={{
                                    width: 30,
                                    height: 30,
                                    borderRadius: "50%",
                                    background: "var(--cds-layer-02)",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    border: "1px solid var(--cds-border-subtle-01)",
                                    flexShrink: 0,
                                  }}
                                >
                                  <TelegramBrand size={18} />
                                </div>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontSize: "0.875rem", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                    {b.bot.name ?? b.name}
                                  </div>
                                  <div style={{ color: "var(--cds-text-secondary)", fontSize: "0.72rem" }}>
                                    {b.bot.username ? `@${b.bot.username}` : "\u00A0"}
                                  </div>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell style={{ whiteSpace: "nowrap" }}>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                                {pill(connected ? "success" : "warning", connected ? "Connected" : "Configured")}
                                {wh && pill(installed ? "success" : "warning", installed ? "Webhook installed" : "Webhook missing")}
                              </div>
                            </TableCell>
                            <TableCell style={{ whiteSpace: "nowrap" }}>
                              {wh && installed ? (
                                <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap" }}>
                                  <Button kind="ghost" size="sm" onClick={() => handleInstall(b.id)}>Reinstall</Button>
                                  {pending > 0 && <Tag type="warm-gray" size="sm">{pending} pending</Tag>}
                                  {wh.lastError && <Tag type="red" size="sm" title={wh.lastError}>last error</Tag>}
                                </div>
                              ) : (
                                <Button size="sm" kind="ghost" renderIcon={LinkIcon} onClick={() => handleInstall(b.id)}>
                                  {wh ? "Install" : "Checking…"}
                                </Button>
                              )}
                            </TableCell>
                            <TableCell style={{ whiteSpace: "nowrap" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                                <span style={{ fontSize: "0.85rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                  {agentName(b.linked?.agentId) ?? b.linked?.agentId ?? "—"}
                                </span>
                                <Button
                                  kind="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setConnectId(b.id);
                                    setConnectAgentId(b.linked?.agentId ?? "");
                                  }}
                                >
                                  Change flow
                                </Button>
                              </div>
                            </TableCell>
                            <TableCell style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                              <div style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                                <Button
                                  kind="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setTestId(b.id);
                                    setTestChat("");
                                    setTestText("");
                                  }}
                                >
                                  Send test
                                </Button>
                                <Button kind="ghost" size="sm" onClick={() => setDeleteId(b.id)}>Remove</Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>

                {lastTest && (
                  <p style={{ fontSize: "0.75rem", color: "var(--cds-support-success-01)", margin: "0.5rem 0 0" }}>
                    {lastTest.msg}
                  </p>
                )}
              </div>
            )}
          </div>

          <div style={{ marginTop: "1.5rem" }}>
            <p style={label}>How to set up</p>
            <ol style={{ margin: "0.4rem 0 0", paddingLeft: "1.25rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
              {active.steps.map((s) => (
                <li key={s} style={{ fontSize: "0.85rem", color: "var(--cds-text-secondary)", lineHeight: 1.5 }}>
                  {s}
                </li>
              ))}
            </ol>
          </div>
        </section>
      </div>

      <Modal
        open={showCreate}
        size="sm"
        onRequestClose={() => setShowCreate(false)}
        onRequestSubmit={handleCreate}
        modalHeading="Add Telegram bot"
        primaryButtonText={busy ? "Adding…" : "Add bot"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!newName.trim() || !newToken.trim() || busy}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <TextInput id="tg-name" labelText="Name" placeholder="Support bot" value={newName} onChange={(e) => setNewName((e.target as HTMLInputElement).value)} />
          <TextInput
            id="tg-token"
            labelText="Bot token"
            type="password"
            placeholder="123456:ABC-DEF…"
            helperText="Create a bot with @BotFather on Telegram, then paste the token it gives you."
            value={newToken}
            onChange={(e) => setNewToken((e.target as HTMLInputElement).value)}
          />
          <div>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, marginBottom: "0.4rem" }}>Connect to a flow</p>
            <Select id="tg-new-flow" labelText="" value={newAgentId} onChange={(e) => setNewAgentId(e.target.value)}>
              <SelectItem value="" text="Later — skip for now" />
              {agents.map((a) => (
                <SelectItem key={a.id} value={a.id} text={a.name} />
              ))}
            </Select>
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: "0.4rem 0 0" }}>
              The chosen flow answers this bot. You can change it anytime.
            </p>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!connectId}
        size="sm"
        onRequestClose={() => setConnectId(null)}
        onRequestSubmit={handleConnect}
        modalHeading="Connect to a flow"
        primaryButtonText={busy ? "Connecting…" : "Connect"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!connectAgentId || busy}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <p style={{ fontSize: "0.875rem", margin: 0 }}>
            Flow attached to this bot. Its <code>chat output</code> nodes will send replies over Telegram; inbound messages route to this flow.
          </p>
          <div>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, marginBottom: "0.4rem" }}>Flow</p>
            <Select id="tg-connect-flow" labelText="" value={connectAgentId} onChange={(e) => setConnectAgentId(e.target.value)}>
              <SelectItem value="" text="Select a flow…" />
              {agents.map((a) => (
                <SelectItem key={a.id} value={a.id} text={a.name} />
              ))}
            </Select>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!testId}
        size="sm"
        onRequestClose={() => setTestId(null)}
        onRequestSubmit={handleTest}
        modalHeading="Send a test message"
        primaryButtonText={busy ? "Sending…" : "Send test"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!testChat.trim() || busy}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <TextInput
            id="tg-test-chat"
            labelText="Your Telegram chat id"
            placeholder="123456789"
            value={testChat}
            onChange={(e) => setTestChat((e.target as HTMLInputElement).value)}
          />
          <TextInput id="tg-test-text" labelText="Message (optional)" placeholder="Hello from Flenq!" value={testText} onChange={(e) => setTestText((e.target as HTMLInputElement).value)} />
          <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
            Don't know your chat id? Message the bot once, then ping @userinfobot — it replies with your id.
          </p>
        </div>
      </Modal>

      <Modal
        open={!!deleteId}
        size="sm"
        modalHeading="Remove Telegram bot"
        primaryButtonText="Remove"
        secondaryButtonText="Cancel"
        danger
        onRequestClose={() => setDeleteId(null)}
        onRequestSubmit={handleDelete}
      >
        <p style={{ fontSize: "0.875rem" }}>This removes the bot's credentials and detaches its flow. Inbound webhooks will fail until reinstalled.</p>
      </Modal>
    </div>
  );
}