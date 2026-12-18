import { Hono } from "hono";
import { z } from "zod";
import {
  requestOrigin,
  requireAdmin,
  requireUser,
  type AppEnv,
  type Listener,
} from "../auth/identity.ts";
import type { Db } from "../db/index.ts";
import type { Fetch } from "../github/client.ts";
import {
  buildManifest,
  convertManifest,
  manifestUrl,
  type ManifestStates,
} from "../github/manifest.ts";
import type { GithubMonitor } from "../github/monitor.ts";
import { deleteGithubApp, listGithubApps, saveGithubApp } from "../github/store.ts";
import type { SecretStore } from "../secrets.ts";
import { dependents, stillInUse } from "../pools/dependents.ts";
import { json } from "./validate.ts";

export type GithubDeps = {
  db: Db;
  secrets: SecretStore;
  listener: Listener;
  github: GithubMonitor;
  states: ManifestStates;
  fetch: Fetch;
  /** github.com and its API; GitHub Enterprise Server would differ. */
  webBase?: string;
  apiBase?: string;
  /** Demo data: never send anyone to the real GitHub to create an app. */
  demo?: boolean;
};

/** GitHub App setup through the manifest flow, and app management. */
export function githubRoutes(deps: GithubDeps) {
  const webBase = deps.webBase ?? "https://github.com";
  const apiBase = deps.apiBase ?? "https://api.github.com";
  return new Hono<AppEnv>()
    .post(
      "/manifest",
      requireAdmin(),
      json(
        z.object({
          org: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/, "That isn't a GitHub organization name.")
            .nullable(),
          /** The page that started it, for GitHub's redirect back: Settings, or the setup flow. */
          from: z.enum(["settings", "start"]).optional(),
        }),
      ),
      (c) => {
        if (deps.demo)
          return c.json({ error: "Creating a GitHub App isn't available with demo data." }, 409);
        const { org, from } = c.req.valid("json");
        const { origin } = requestOrigin(c, deps.listener);
        const state = deps.states.issue(from);
        // App names are unique across GitHub; GitHub's page lets the admin change it.
        const name = `Runyard ${randomSuffix()}`;
        return c.json({
          action: manifestUrl(webBase, org, state),
          manifest: JSON.stringify(buildManifest(name, origin)),
        });
      },
    )
    .get("/manifest/callback", async (c) => {
      const { code, state } = c.req.query();
      const back = state ? deps.states.consume(state) : null;
      if (!code || !back) return c.redirect("/settings/github?error=expired", 302);
      const page = back === "start" ? "/start" : "/settings/github";
      try {
        const conversion = await convertManifest(deps.fetch, apiBase, code);
        const app = await saveGithubApp(deps.db, deps.secrets, conversion, apiBase);
        void deps.github.refreshAll();
        return c.redirect(`${page}?created=${encodeURIComponent(app.id)}`, 302);
      } catch (error) {
        console.error(error);
        return c.redirect(`${page}?error=conversion`, 302);
      }
    })
    .post("/refresh", requireUser(), async (c) => {
      await deps.github.refreshAll();
      return c.json({ ok: true });
    })
    .delete("/apps/:id", requireAdmin(), (c) => {
      const id = c.req.param("id");
      const app = listGithubApps(deps.db).find((a) => a.id === id);
      if (!app) return c.json({ error: "No such GitHub App." }, 404);
      const left = dependents(deps.db, { forgeId: id });
      if (left.length)
        return c.json(
          {
            error: stillInUse(
              app.name,
              left,
              "Remove them through their machines' reviews first (Decommission, or edit their pools): Runyard needs the app's credentials to deregister them.",
            ),
            code: "inUse",
          },
          409,
        );
      deleteGithubApp(deps.db, deps.secrets, id);
      void deps.github.refreshAll();
      return c.json({ ok: true });
    });
}

function randomSuffix() {
  return crypto.randomUUID().slice(0, 6);
}
