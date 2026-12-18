import type { UpdateRun } from "@runyard/core";
import { expect, test } from "vite-plus/test";
import { OVERDUE_MS, STAGE_LABEL, updatePhase } from "./update.ts";

const run = (over: Partial<UpdateRun> = {}): UpdateRun => ({
  id: 7,
  by: "ada",
  from: "0.3.0",
  to: "0.4.0",
  startedAt: 1000,
  finishedAt: null,
  result: null,
  error: null,
  stage: "downloading",
  ...over,
});
const at = { unreachable: false, lastHeard: 5000, now: 5000 };

test("is idle until an update runs, and once someone else's has ended", () => {
  expect(updatePhase({ run: null, startedId: null, ...at })).toEqual({ kind: "idle" });
  const ended = run({ result: "failed", error: "No." });
  expect(updatePhase({ run: ended, startedId: null, ...at })).toEqual({ kind: "idle" });
});

test("follows a running update's stages, whoever started it", () => {
  expect(updatePhase({ run: run(), startedId: 7, ...at })).toEqual({
    kind: "working",
    stage: "downloading",
  });
  expect(updatePhase({ run: run({ stage: "installing" }), startedId: null, ...at })).toEqual({
    kind: "working",
    stage: "installing",
  });
  // Started here, before the first answer that shows it.
  expect(updatePhase({ run: run({ id: 6, result: "succeeded" }), startedId: 7, ...at })).toEqual({
    kind: "working",
    stage: "checking",
  });
  expect(STAGE_LABEL.downloading("0.4.0")).toBe("Downloading 0.4.0");
});

test("while Runyard doesn't answer it's restarting, then overdue", () => {
  const away = { run: run({ stage: "restarting" }), startedId: 7, unreachable: true };
  expect(updatePhase({ ...away, lastHeard: 5000, now: 5000 + OVERDUE_MS })).toEqual({
    kind: "away",
    overdue: false,
  });
  expect(updatePhase({ ...away, lastHeard: 5000, now: 5001 + OVERDUE_MS })).toEqual({
    kind: "away",
    overdue: true,
  });
});

test("ends with the record Runyard gives once it answers again", () => {
  expect(updatePhase({ run: run({ result: "succeeded" }), startedId: 7, ...at })).toEqual({
    kind: "done",
  });
  expect(
    updatePhase({ run: run({ result: "failed", error: "Bad checksum." }), startedId: 7, ...at }),
  ).toEqual({ kind: "failed", error: "Bad checksum." });
  // Even if the request after it fails.
  expect(
    updatePhase({ run: run({ result: "succeeded" }), startedId: 7, ...at, unreachable: true }),
  ).toEqual({ kind: "done" });
});
