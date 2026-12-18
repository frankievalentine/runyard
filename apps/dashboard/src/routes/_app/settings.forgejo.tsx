import { createFileRoute, redirect } from "@tanstack/react-router";
import { Connect, ConnectionRows } from "../../components/settings/ForgejoParts.tsx";
import { PageHead, Panel } from "../../components/tt.tsx";
import { Note, SIcon } from "../../components/settings/parts.tsx";
import { useYard } from "../../lib/yard.ts";
import { plural } from "../../lib/format.ts";
import { sessionQuery } from "../../lib/queries.ts";

export const Route = createFileRoute("/_app/settings/forgejo")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.user?.role !== "admin") throw redirect({ to: "/" });
  },
  component: ForgejoSettings,
});

function ForgejoSettings() {
  const { forgejo } = useYard();
  const n = forgejo.connections.length;
  return (
    <div>
      <PageHead
        back={{ to: "/settings/connections", label: "Settings" }}
        sign={<SIcon name="link" size={26} />}
        title="Forgejo"
        lede="Runyard reads and registers runners on a Forgejo instance with one user's access token: that user's own runners and those of the organizations they own."
      />
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-[18px] 3xl:grid-cols-[minmax(0,1fr)_480px]">
        <Panel title="Connections" meta={n ? plural(n, "connection") : "None yet"}>
          {n === 0 ? (
            <Note>No Forgejo connection yet. Add one with an access token.</Note>
          ) : (
            forgejo.connections.map((c) => <ConnectionRows key={c.forgeId} conn={c} />)
          )}
        </Panel>
        <Connect />
      </div>
    </div>
  );
}
