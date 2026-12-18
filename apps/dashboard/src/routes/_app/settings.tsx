import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * Settings, in sections (components/settings/SettingsPage.tsx): /settings/account,
 * /settings/connections, /settings/host and /settings/users, and on phones /settings lists them.
 * GitHub and Forgejo have their own pages under Connections.
 */
export const Route = createFileRoute("/_app/settings")({
  component: Outlet,
});
