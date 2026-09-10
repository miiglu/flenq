import { useCallback, useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Button,
  InlineNotification,
  InlineLoading,
  Modal,
  TextInput,
} from "@carbon/react";
import { Add, Copy, Link as LinkIcon, TrashCan, Edit } from "@carbon/icons-react";
import { TelegramBrand } from "~/components/TelegramBrand";
import {
  listTelegramIntegrations,
  createTelegramIntegration,
  connectTelegramIntegration,
  installTelegramWebhook,
  testTelegramIntegration,
  deleteTelegramIntegration,
  listAgents,
} from "~/lib/api";
import type { TelegramBotView, AgentRecord } from "~/lib/api";

type Notice = { kind: "error" | "success"; msg: string } | null;

const card: CSSProperties = {
  border: "1px solid var(--cds-border-subtle-01)",
  borderRadius: 8,
  padding: "1rem 1.25rem",
  background: "var(--cds-layer-01)",
};

const label: CSSProperties = {
  fontSize: "0.7rem",
  fontWeight: 600,
  color: "var(--cds-text-secondary)",
  textTransform: "uppercase",
  letterSpacing: "0.02em",
  margin: 0,
};

export default function TelegramIntegrations() {
  const [bots, setBots] = useState<TelegramBotView[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, a] = await Promise.all([listTelegramIntegrations(), listAgents().catch(() => [] as AgentRecord[])]);
      setBots(Array.isArray(b) ? b : []);
      setAgents(Array.isArray(a) ? a : []);
      setNotice(null);
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Failed to load integrations" });
    } finally {
      setLoading(false);
    }
  }, []);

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
      setConnectId(null);
      setConnectAgentId("");
      setLastTest(null);
      await load();
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Connect failed" });
    } finally {
      setBusy(false);
    }
  }, [connectId, connectAgentId, load]);

  const handleInstall = useCallback(async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await installTelegramWebhook(id);
      setNotice({ kind: "success", msg: "Webhook installed — message your bot to trigger the flow." });
    } catch (e) {
      setNotice({ kind: "error", msg: e instanceof Error ? e.message : "Install failed" });
    } finally {
      setBusy(false);
    }
  }, []);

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

  const copy = useCallback(async (value: string | null) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      /* clipboard unavailable */
    }
  }, []);

  if (loading) return <InlineLoading description="Loading integrations…" />;

  return (
    <Stack gap={4}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", margin: 0 }}>
          Channel integrations connect a messaging bot to one of your flows. Each bot owns its webhook + credentials.
        </p>
        <Button size="sm" renderIcon={Add} onClick={() => setShowCreate(true)}>
          Add bot
        </Button>
      </div>

      {notice && (
        <InlineNotification kind={notice.kind} title={notice.kind === "error" ? "Action failed" : "Success"} subtitle={notice.msg} onCloseButtonClick={() => setNotice(null)} lowContrast />
      )}

      {bots.length === 0 && (
        <div style={{ ...card, display: "flex", flexDirection: "column", gap: "0.5rem", alignItems: "flex-start" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <TelegramBrand size={20} />
            <strong>No Telegram bots yet</strong>
          </div>
          <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", margin: 0 }}>
            Create a bot with @BotFather, paste its token here, pick the flow it answers, then message your bot to go live.
          </p>
          <Button size="sm" renderIcon={Add} onClick={() => setShowCreate(true)}>
            Add your first bot
          </Button>
        </div>
      )}

      {bots.map((b) => {
        const serverStatus = b.status === "connected";
        return (
          <div key={b.id} style={card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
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
                  <TelegramBrand size={22} />
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    <strong style={{ fontSize: "0.95rem" }}>{b.bot.name ?? b.name}</strong>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.3rem",
                        fontSize: "0.7rem",
                        padding: "2px 8px",
                        borderRadius: 999,
                        background: serverStatus ? "var(--cds-support-success-10)" : "var(--cds-support-warning-10)",
                        color: serverStatus ? "var(--cds-support-success-01)" : "var(--cds-support-warning-01)",
                      }}
                    >
                      <span style={{ width: 7, height: 7, borderRadius: "50%", background: serverStatus ? "var(--cds-support-success-01)" : "var(--cds-support-warning-01)" }} />
                      {serverStatus ? "Connected" : "Configured"}
                    </span>
                  </div>
                  <div style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem" }}>{b.bot.username ? `@${b.bot.username}` : b.name}</div>
                </div>
              </div>
              <Button kind="ghost" size="sm" renderIcon={TrashCan} hasIconOnly iconDescription="Delete bot" onClick={() => setDeleteId(b.id)} />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "1rem", marginTop: "1rem" }}>
              <div>
                <p style={label}>Linked flow</p>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.3rem" }}>
                  <span style={{ fontSize: "0.9rem" }}>{b.linked ? (agentName(b.linked.agentId) ?? b.linked.agentId) : "—"}</span>
                  <Button kind="ghost" size="sm" renderIcon={Edit} onClick={() => { setConnectId(b.id); setConnectAgentId(b.linked?.agentId ?? ""); }}>
                    {b.linked ? "Change" : "Connect a flow"}
                  </Button>
                </div>
              </div>
              <div>
                <p style={label}>Webhook URL</p>
                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginTop: "0.3rem" }}>
                  <code
                    style={{
                      fontSize: "0.75rem",
                      background: "var(--cds-layer-02)",
                      padding: "2px 6px",
                      borderRadius: 4,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      maxWidth: 300,
                    }}
                    title={b.webhookUrl ?? ""}
                  >
                    {b.webhookUrl ?? "—"}
                  </code>
                  {b.webhookUrl && <Button kind="ghost" size="sm" renderIcon={Copy} hasIconOnly iconDescription="Copy webhook URL" onClick={() => copy(b.webhookUrl)} />}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", gap: "0.5rem", marginTop: "1rem" }}>
              <Button size="sm" kind="ghost" onClick={() => handleInstall(b.id)}>
                Install webhook
              </Button>
              <Button size="sm" kind="ghost" onClick={() => { setTestId(b.id); setTestChat(""); setTestText(""); }}>
                Send test message
              </Button>
            </div>

            {lastTest?.id === b.id && (
              <p style={{ fontSize: "0.75rem", color: "var(--cds-support-success-01)", margin: "0.5rem 0 0" }}>
                <LinkIcon size={14} style={{ verticalAlign: "middle" }} /> {lastTest.msg}
              </p>
            )}
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: "0.6rem 0 0" }}>
              Setup: open Telegram → search <strong>{b.bot.username ? `@${b.bot.username}` : b.name}</strong> → press <strong>Start</strong> → send a message. Test replies go to the chat id you enter.
            </p>
          </div>
        );
      })}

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
        <Stack gap={4}>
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
            <select
              value={newAgentId}
              onChange={(e) => setNewAgentId(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: 4,
                border: "1px solid var(--cds-border-subtle-01)",
                background: "var(--cds-field-01)",
                color: "var(--cds-text-primary)",
                fontSize: "0.8rem",
              }}
            >
              <option value="">Later — skip for now</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: "0.4rem 0 0" }}>
              The chosen flow answers this bot. You can change it anytime.
            </p>
          </div>
        </Stack>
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
        <Stack gap={4}>
          <p style={{ fontSize: "0.875rem", margin: 0 }}>
            Flow attached to this bot. Its <code>chat output</code> nodes will send replies over Telegram; inbound messages route to this flow.
          </p>
          <div>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, marginBottom: "0.4rem" }}>Flow</p>
            <select
              value={connectAgentId}
              onChange={(e) => setConnectAgentId(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: 4,
                border: "1px solid var(--cds-border-subtle-01)",
                background: "var(--cds-field-01)",
                color: "var(--cds-text-primary)",
                fontSize: "0.8rem",
              }}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        </Stack>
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
        <Stack gap={4}>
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
        </Stack>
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
    </Stack>
  );
}

function Stack({ children, gap }: { children: ReactNode; gap: number }) {
  return <div style={{ display: "flex", flexDirection: "column", gap }}>{children}</div>;
}