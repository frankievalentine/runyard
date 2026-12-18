import type { UpdateRun, UpdateStage } from "@runyard/core";

/** What the Version card shows about an update that an admin started. */
export type UpdatePhase =
  | { kind: "idle" }
  | { kind: "working"; stage: UpdateStage }
  /** Runyard isn't answering: it's restarting, or `overdue` if that has taken too long. */
  | { kind: "away"; overdue: boolean }
  | { kind: "done" }
  | { kind: "failed"; error: string };

/** How long Runyard may stay unreachable before the card says it hasn't come back. */
export const OVERDUE_MS = 2 * 60_000;

export const STAGE_LABEL: Record<UpdateStage, (to: string) => string> = {
  checking: () => "Checking the service",
  downloading: (to) => `Downloading ${to}`,
  verifying: () => "Checking the download",
  "backing-up": (to) => `Trying ${to} on a copy of the database`,
  installing: () => "Replacing the binary",
  restarting: () => "Restarting",
};

/**
 * Where an update is, from the last answer Runyard gave. `startedId` is the update this tab
 * started, if it did; an update someone else started is followed while it runs.
 */
export function updatePhase(input: {
  run: UpdateRun | null;
  startedId: number | null;
  /** Whether the last request to Runyard failed. */
  unreachable: boolean;
  /** When Runyard last answered. */
  lastHeard: number;
  now: number;
}): UpdatePhase {
  const { run, startedId, unreachable, lastHeard, now } = input;
  if (startedId === null && run?.result !== null) return { kind: "idle" };
  if (run && (startedId === null || run.id === startedId)) {
    if (run.result === "succeeded") return { kind: "done" };
    if (run.result === "failed")
      return { kind: "failed", error: run.error ?? "The update failed." };
  }
  if (unreachable) return { kind: "away", overdue: now - lastHeard > OVERDUE_MS };
  // A running update without a stage is one whose Runyard is on its way down.
  return {
    kind: "working",
    stage: run?.result === null ? (run.stage ?? "restarting") : "checking",
  };
}
