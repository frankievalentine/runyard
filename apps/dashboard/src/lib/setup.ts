import { nextAccessStep, type YardView } from "@runyard/core";
import { runnerFor } from "./pools.ts";

export type SetupStep = {
  id: "forge" | "machine" | "pool" | "runners";
  title: string;
  done: boolean;
  detail: string;
};

/** The setup steps, read from what's already set up. Nothing is stored. */
export function setupSteps(view: YardView): SetupStep[] {
  const githubReady = view.github.apps.some((a) => a.installations.length > 0);
  const forgejoReady = view.forgejo.connections.some((c) => !c.error);
  const reachable = view.machines.filter((m) => m.connection.state === "connected");
  const stuck = machineToConnect(view);
  const pools = view.pools.pools;
  const runners = view.pools.desired.filter((d) => runnerFor(view, d));
  // An on-demand pool's runners exist only per job; its installed software is the step done.
  const templates = view.pools.templateRecords.length;
  return [
    {
      id: "forge",
      title: "Connect GitHub or Forgejo",
      done: githubReady || forgejoReady,
      detail:
        githubReady && forgejoReady
          ? "GitHub and Forgejo are both connected."
          : githubReady
            ? "GitHub is connected."
            : forgejoReady
              ? "Forgejo is connected."
              : view.github.apps.length
                ? "Install the GitHub App on the accounts whose repositories your runners serve."
                : "Create Runyard's GitHub App, or connect a Forgejo account.",
    },
    {
      id: "machine",
      title: "Add a machine",
      done: reachable.length > 0,
      detail: reachable.length
        ? `${reachable.length} reachable over SSH.`
        : stuck
          ? `${stuck.machine.name}: ${stuck.step.title}. ${stuck.step.detail}`
          : view.machines.length
            ? "Checking your machines over SSH…"
            : "Pick a device from your tailnet or enter any SSH target.",
    },
    {
      id: "pool",
      title: "Create a pool",
      done: pools.length > 0,
      detail: pools.length
        ? `${pools.map((p) => p.name).join(", ")}.`
        : "Choose labels, machines and the accounts or repositories to serve.",
    },
    {
      id: "runners",
      title: "Install runners",
      done: runners.length > 0 || templates > 0,
      detail: runners.length
        ? `${runners.length} of ${view.pools.desired.length} runners registered.`
        : templates
          ? "Runner software installed for on-demand pools."
          : "Review a machine's changes, then run them.",
    },
  ];
}

/** Whether the four setup steps are done; a first job isn't needed. */
export function setupFinished(view: YardView): boolean {
  return setupSteps(view).every((s) => s.done);
}

/** The first machine with runners still to install, for the last step's link. */
export function machineToReview(view: YardView): string | null {
  return view.pools.desired.find((d) => !runnerFor(view, d))?.machineId ?? null;
}

/** The first machine Runyard can't get into yet, and the step it's stuck on. */
export function machineToConnect(view: YardView) {
  for (const machine of view.machines) {
    const step = nextAccessStep(machine);
    if (step) return { machine, step };
  }
  return null;
}

/** The setup flow's stops: the setup steps, then a first job. */
export type StartStop = {
  id: SetupStep["id"] | "job";
  label: string;
  done: boolean;
  detail: string;
};

const STOP_LABELS: Record<StartStop["id"], string> = {
  forge: "Connect a forge",
  machine: "Add a machine",
  pool: "Create a pool",
  runners: "Review and run",
  job: "Send a job",
};

/**
 * The setup flow's stops, from what exists and whether any job has finished on a runner yet
 * (`jobsSeen`). `current` is the first stop not done, or the last stop once all are.
 */
export function startStops(
  view: YardView,
  jobsSeen: boolean,
): { stops: StartStop[]; current: number; finished: boolean } {
  const steps: StartStop[] = setupSteps(view).map((s) => ({ ...s, label: STOP_LABELS[s.id] }));
  steps.push({
    id: "job",
    label: STOP_LABELS.job,
    done: jobsSeen,
    detail: jobsSeen
      ? "Your runners have taken jobs."
      : "Point a workflow at your pool, or run a short test job on one of its runners.",
  });
  const next = steps.findIndex((s) => !s.done);
  return {
    stops: steps,
    current: next === -1 ? steps.length - 1 : next,
    finished: next === -1,
  };
}

/**
 * Where Continue goes from stop `from`: the next stop not done after it, else the first one not
 * done before it, else null when every stop is done.
 */
export function nextStop(stops: StartStop[], from: number): number | null {
  const after = stops.findIndex((s, i) => i > from && !s.done);
  if (after !== -1) return after;
  const before = stops.findIndex((s) => !s.done);
  return before === -1 || before === from ? null : before;
}
