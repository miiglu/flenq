import { useState } from "react";
import {
  Theme,
  Grid,
  Column,
  Stack,
  TextInput,
  Button,
  InlineNotification,
  Heading,
  Section,
  Header,
  HeaderName,
} from "@carbon/react";
import { ArrowRight, UserAvatar } from "@carbon/icons-react";
import { createUser } from "~/lib/api";
import { signIn } from "~/lib/auth";
import { useNavigate } from "react-router";

export function meta() {
  return [{ title: "Flenq — Sign in" }];
}

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = email.trim().length > 0 && !loading;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setLoading(true);
    setError(null);
    try {
      const user = await createUser({ email: email.trim(), name: name.trim() || null, role: "developer" });
      signIn({ id: user.id, role: "developer", email: user.email, name: user.name ?? undefined });
      // Fresh identity — don't inherit a stale flow from a previous session/db.
      localStorage.removeItem("flenq-agent-id");
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
      setLoading(false);
    }
  }

  return (
    <Theme theme="white">
      <Header aria-label="Flenq">
        <HeaderName href="/" prefix="Miiglu">
          Flenq
        </HeaderName>
      </Header>
      <main style={{ display: "flex", minHeight: "calc(100vh - 3rem)", alignItems: "center", justifyContent: "center", background: "var(--cds-layer-02)" }}>
        <Grid style={{ width: "100%", maxWidth: 480, padding: "2rem" }}>
          <Column span={12}>
            <Section>
              <Stack gap={6}>
                <Stack gap={2}>
                  <Heading>Welcome to Flenq</Heading>
                  <p style={{ color: "var(--cds-text-secondary)" }}>
                    Create your identity to start building agent flows.
                  </p>
                </Stack>

                {error && (
                  <InlineNotification
                    kind="error"
                    title="Sign-in failed"
                    subtitle={error}
                    onCloseButtonClick={() => setError(null)}
                    lowContrast
                  />
                )}

                <form onSubmit={handleSubmit}>
                  <Stack gap={5}>
                    <TextInput
                      id="login-name"
                      labelText="Full name"
                      placeholder="Ada Lovelace"
                      value={name}
                      onChange={(e) => setName((e.target as HTMLInputElement).value)}
                      size="lg"
                    />
                    <TextInput
                      id="login-email"
                      labelText="Email"
                      type="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail((e.target as HTMLInputElement).value)}
                      size="lg"
                    />
                    <Button type="submit" renderIcon={ArrowRight} disabled={!canSubmit} size="lg">
                      {loading ? "Creating account…" : "Continue to editor"}
                    </Button>
                  </Stack>
                </form>

                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                  <UserAvatar size={16} />
                  <span>Your flows, functions and connections are tied to this identity.</span>
                </div>
              </Stack>
            </Section>
          </Column>
        </Grid>
      </main>
    </Theme>
  );
}