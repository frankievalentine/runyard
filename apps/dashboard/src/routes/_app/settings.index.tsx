import { createFileRoute, redirect } from "@tanstack/react-router";
import { SettingsList } from "../../components/settings/SettingsPage.tsx";
import { NARROW } from "../../lib/media.ts";
import { sessionQuery } from "../../lib/queries.ts";

/**
 * Settings' list of sections, on phones and tablets for admins. Desktop shows the list beside a
 * section, and viewers have only Account, so both go straight to Account.
 */
export const Route = createFileRoute("/_app/settings/")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.user?.role !== "admin" || !window.matchMedia(NARROW).matches)
      throw redirect({ to: "/settings/account" });
  },
  component: SettingsList,
});
