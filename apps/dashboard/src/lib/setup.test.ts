import type { YardView } from "@runyard/core";
import { expect, test } from "vite-plus/test";
import {
  machineToConnect,
  machineToReview,
  nextStop,
  setupFinished,
  setupSteps,
  startStops,
} from "./setup.ts";

const empty = {
  machines: [],
  github: { apps: [] },
  forgejo: { connections: [] },
  runners: [],
  pools: { pools: [], desired: [], registrations: [], collisions: [], templateRecords: [] },
} as unknown as YardView;

test("a fresh install has nothing done", () => {
  expect(setupSteps(empty).map((s) => s.done)).toEqual([false, false, false, false]);
});

test("steps follow what exists", () => {
  const scope = { forgeId: "fj_1", kind: "user", target: "frankie" };
  const view = {
    ...empty,
    forgejo: { connections: [{ forgeId: "fj_1", error: null }] },
    machines: [
      {
        id: "m1",
        sshTarget: "box",
        transport: "openssh",
        health: null,
        connection: { state: "connected" },
      },
    ],
    pools: {
      pools: [{ id: "p1", name: "ci" }],
      desired: [
        { machineId: "m1", name: "box-ci-01", scope },
        { machineId: "m1", name: "box-ci-02", scope },
      ],
      registrations: [],
      collisions: [],
      templateRecords: [],
    },
    runners: [{ name: "box-ci-01", scope }],
  } as unknown as YardView;
  const steps = setupSteps(view);
  expect(steps.map((s) => s.done)).toEqual([true, true, true, true]);
  expect(steps[3]?.detail).toBe("1 of 2 runners registered.");
  expect(machineToReview(view)).toBe("m1");
});

test("an app without installations isn't connected yet", () => {
  const view = { ...empty, github: { apps: [{ installations: [] }] } } as unknown as YardView;
  expect(setupSteps(view)[0]).toMatchObject({
    done: false,
    detail: expect.stringContaining("Install the GitHub App"),
  });
});

test("installed runner software for an on-demand pool completes the last step", () => {
  const view = {
    ...empty,
    pools: { ...empty.pools, templateRecords: [{ key: "t" }] },
  } as unknown as YardView;
  expect(setupSteps(view)[3]).toMatchObject({
    done: true,
    detail: "Runner software installed for on-demand pools.",
  });
});

test("the machine step names the first machine Runyard can't get into, and why", () => {
  const view = {
    ...empty,
    machines: [
      {
        id: "m1",
        name: "Builder",
        sshTarget: "ci@builder",
        transport: "openssh",
        os: "linux",
        health: null,
        connection: { state: "error", detail: "Refused.", problem: "loginRefused" },
      },
    ],
  } as unknown as YardView;
  const step = setupSteps(view).find((s) => s.id === "machine")!;
  expect(step.done).toBe(false);
  expect(step.detail).toMatch(/^Builder: Authorize Runyard's key\. Refused\./);
  expect(machineToConnect(view)?.machine.id).toBe("m1");
});

test("the setup flow adds a first job, and starts at the first stop not done", () => {
  const fresh = startStops(empty, false);
  expect(fresh.stops.map((s) => s.label)).toEqual([
    "Connect a forge",
    "Add a machine",
    "Create a pool",
    "Review and run",
    "Send a job",
  ]);
  expect(fresh.current).toBe(0);
  expect(fresh.finished).toBe(false);
  const ready = {
    ...empty,
    forgejo: { connections: [{ forgeId: "fj_1", error: null }] },
  } as unknown as YardView;
  expect(startStops(ready, false).current).toBe(1);
  // A job counts even before the other steps read as done (runners Runyard didn't install).
  expect(startStops(empty, true).stops.at(-1)?.done).toBe(true);
});

test("setup is finished once the four steps are done, without a job", () => {
  expect(setupFinished(empty)).toBe(false);
});

test("Continue goes to the next stop not done, then back to any skipped", () => {
  const stop = (done: boolean) => ({ id: "forge", label: "", done, detail: "" }) as const;
  const stops = [stop(true), stop(false), stop(false), stop(true), stop(false)];
  expect(nextStop(stops, 0)).toBe(1);
  expect(nextStop(stops, 1)).toBe(2);
  expect(nextStop(stops, 2)).toBe(4);
  // Past the last open stop, back to the first one skipped.
  expect(nextStop(stops, 4)).toBe(1);
  expect(nextStop([stop(true), stop(false)], 1)).toBe(null);
  expect(nextStop([stop(true), stop(true)], 0)).toBe(null);
});

test("the forge step names both forges once both are connected", () => {
  const view = {
    ...empty,
    github: { apps: [{ installations: [{ id: 1 }] }] },
    forgejo: { connections: [{ forgeId: "fj_1", error: null }] },
  } as unknown as YardView;
  expect(setupSteps(view)[0]).toMatchObject({
    done: true,
    detail: "GitHub and Forgejo are both connected.",
  });
});
