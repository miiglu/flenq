import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/landing.tsx"),
  route("marketplace", "routes/marketplace.tsx"),
  route("pricing", "routes/pricing.tsx"),
  route("docs", "routes/docs.tsx"),
  route("learn", "routes/learn.tsx"),
  route("use-cases", "routes/use-cases.tsx"),
  route("company", "routes/company.tsx"),
  route("security", "routes/security.tsx"),
  route("dashboard", "routes/dashboard.tsx"),
  route("instances", "routes/instances.tsx"),
  route("dashboard/runs", "routes/runs.tsx"),
  route("database", "routes/database.tsx"),
  route("login", "routes/login.tsx"),
  route("editor", "routes/editor.tsx"),
  route("settings", "routes/settings.tsx"),
  route("chat/:pageId", "routes/chat.tsx"),
] satisfies RouteConfig;
