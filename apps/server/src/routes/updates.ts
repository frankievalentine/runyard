import type { UpdateRun } from "@runyard/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireAdmin, requireUser, type AppEnv } from "../auth/identity.ts";
import type { UpdateChecker, UpdateStatus } from "../updates/checker.ts";
import type { UpdateInstaller } from "../updates/installer.ts";
import { json } from "./validate.ts";

export type UpdateDeps = { updates: UpdateChecker; installer: UpdateInstaller };

export type UpdateView = UpdateStatus & {
  /** Whether an admin can update from the dashboard, rather than only with the command. */
  oneClick: boolean;
  /** The last update started from the dashboard, running or ended. */
  run: UpdateRun | null;
};

/** Runyard's version, the latest release and how to update this host. */
export function updateRoutes({ updates, installer }: UpdateDeps) {
  const view = (): UpdateView => ({
    ...updates.status(),
    oneClick: installer.offered(),
    run: installer.latest(),
  });
  return (
    new Hono<AppEnv>()
      .get("/updates", requireUser(), (c) => c.json(view()))
      /** Checks GitHub now, whether or not the daily check is on. */
      .post("/updates/check", requireAdmin(), async (c) => {
        await updates.check();
        return c.json(view());
      })
      .put("/updates/settings", requireAdmin(), json(z.object({ enabled: z.boolean() })), (c) => {
        updates.setEnabled(c.req.valid("json").enabled);
        return c.json(view());
      })
      /**
       * Updates this Runyard to `version`, the one the admin confirmed. It answers once the
       * update has started; the dashboard follows it through `run`.
       */
      .post("/updates/install", requireAdmin(), json(z.object({ version: z.string() })), (c) => {
        const user = c.get("identity").user!;
        installer.begin({
          to: c.req.valid("json").version,
          by: user.username ?? user.tailscaleLogin ?? "an admin",
          latest: updates.status().latest,
        });
        return c.json(view(), 202);
      })
  );
}
