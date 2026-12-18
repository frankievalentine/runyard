import { createFileRoute, redirect } from "@tanstack/react-router";
import { SettingsPage } from "../../components/settings/SettingsPage.tsx";
import { sessionQuery } from "../../lib/queries.ts";

/** A Settings section only admins see; anyone else gets Account. */
export const Route = createFileRoute("/_app/settings/users")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.user?.role !== "admin") throw redirect({ to: "/settings/account" });
  },
  component: () => <SettingsPage section="users" />,
});
