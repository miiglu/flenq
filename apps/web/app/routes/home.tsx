import { useEffect } from "react";
import { useNavigate } from "react-router";
import { Theme, Loading } from "@carbon/react";
import { isAuthenticated } from "~/lib/auth";

export function meta() {
  return [{ title: "Flenq" }];
}

export default function Home() {
  const navigate = useNavigate();

  useEffect(() => {
    navigate(isAuthenticated() ? "/editor" : "/login", { replace: true });
  }, [navigate]);

  return (
    <Theme theme="white">
      <div style={{ display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center" }}>
        <Loading description="Loading Flenq…" withOverlay={false} />
      </div>
    </Theme>
  );
}