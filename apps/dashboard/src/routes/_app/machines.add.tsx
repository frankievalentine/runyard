import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { AddMachine } from "../../components/AddMachine.tsx";
import { sessionQuery } from "../../lib/queries.ts";

export const Route = createFileRoute("/_app/machines/add")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.user?.role !== "admin") throw redirect({ to: "/" });
  },
  /** `machine`: the one just added, so a reload stays on its setup. */
  validateSearch: (search: Record<string, unknown>): { machine?: string } =>
    typeof search.machine === "string" ? { machine: search.machine } : {},
  component: AddMachinePage,
});

function AddMachinePage() {
  const { machine } = Route.useSearch();
  const navigate = useNavigate();
  return (
    <AddMachine
      machineId={machine}
      onMachine={(id) =>
        void navigate({ to: "/machines/add", search: { machine: id }, replace: true })
      }
    />
  );
}
