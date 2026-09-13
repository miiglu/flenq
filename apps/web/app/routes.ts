import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/landing.tsx"),
  route("dashboard", "routes/dashboard.tsx"),
  route("database", "routes/database.tsx"),
  route("login", "routes/login.tsx"),
  route("editor", "routes/editor.tsx"),
  route("settings", "routes/settings.tsx"),
  route("chat/:pageId", "routes/chat.tsx"),
] satisfies RouteConfig;
