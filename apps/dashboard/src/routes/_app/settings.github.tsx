import { createFileRoute, redirect } from "@tanstack/react-router";
import { Webhooks } from "../../components/Webhooks.tsx";
import { PageHead, Panel } from "../../components/tt.tsx";
import { Note, Notice, SIcon } from "../../components/settings/parts.tsx";
import { yardQuery, useYard } from "../../lib/yard.ts";
import { AppRows, CreateApp } from "../../components/settings/GithubParts.tsx";
import { setupFinished } from "../../lib/setup.ts";
import { plural } from "../../lib/format.ts";
import { sessionQuery } from "../../lib/queries.ts";

type Search = { created?: string; error?: string; setup_action?: string };

export const Route = createFileRoute("/_app/settings/github")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    created: typeof search.created === "string" ? search.created : undefined,
    error: typeof search.error === "string" ? search.error : undefined,
    // GitHub's redirect after installing the app, or changing its repositories.
    setup_action: typeof search.setup_action === "string" ? search.setup_action : undefined,
  }),
  beforeLoad: async ({ context, search }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.user?.role !== "admin") throw redirect({ to: "/" });
    // Back from installing the app while setting up: carry on with the setup flow.
    if (search.setup_action && !session.setupDismissed && !session.setupOver) {
      const view = await context.queryClient.ensureQueryData(yardQuery);
      if (!setupFinished(view)) throw redirect({ to: "/start" });
    }
  },
  component: GithubSettings,
});

function GithubSettings() {
  const { github } = useYard();
  const { created, error } = Route.useSearch();
  const justCreated = github.apps.find((a) => a.forgeId === created);
  return (
    <div>
      <PageHead
        back={{ to: "/settings/connections", label: "Settings" }}
        sign={<SIcon name="link" size={26} />}
        title="GitHub"
        lede="Runyard reads runners and jobs through its own GitHub App, installed on the accounts whose repositories your runners serve."
      />
      {error && (
        <Notice tone="bad" title="The GitHub App wasn't set up">
          {error === "expired"
            ? "The setup link expired or was already used. Start again below."
            : "GitHub didn't accept the setup code. Start again below."}
        </Notice>
      )}
      {justCreated && justCreated.installations.length === 0 && (
        <Notice tone="warn" title={`${justCreated.name} is ready to install`}>
          Install it on {justCreated.owner} and choose which repositories its runners serve.{" "}
          <a href={justCreated.installUrl} className="font-semibold underline">
            Install on GitHub
          </a>
        </Notice>
      )}
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-[18px] 3xl:grid-cols-[minmax(0,1fr)_480px]">
        <div className="flex min-w-0 flex-col gap-3 lg:gap-[18px]">
          <Panel
            title="Apps"
            meta={github.apps.length ? plural(github.apps.length, "app") : "None yet"}
          >
            {github.apps.length === 0 ? (
              <Note>No GitHub App yet. Create one below; GitHub asks you to confirm it.</Note>
            ) : (
              github.apps.map((app) => <AppRows key={app.forgeId} app={app} />)
            )}
          </Panel>
          <CreateApp />
        </div>
        {/* Optional, and only useful once an app exists. */}
        <Webhooks />
      </div>
    </div>
  );
}
