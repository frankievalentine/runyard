import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlan } from "./apply.ts";

test("a step with retries is tried again until it works, as launchd needs after a bootout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "runyard-apply-"));
  const counter = join(dir, "tries");
  // Fails twice, then succeeds: like bootstrap while the old service is still stopping.
  const flaky = `n=$(cat '${counter}' 2>/dev/null || echo 0); n=$((n+1)); echo $n > '${counter}'; [ $n -ge 3 ]`;
  await applyPlan(
    {
      kind: "launchagent",
      summary: "test",
      files: [],
      commands: [{ argv: ["sh", "-c", flaky], sudo: false, retries: 5 }],
      logs: "",
    },
    { dryRun: false, log: () => {} },
  );
  expect((await Bun.file(counter).text()).trim()).toBe("3");
});

test("the data directory is created for this user only before the service starts; a dry run doesn't", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "runyard-apply-")), "Runyard");
  const lines: string[] = [];
  const plan = {
    kind: "launchagent" as const,
    summary: "test",
    privateDir: dir,
    files: [],
    commands: [{ argv: ["test", "-d", dir], sudo: false }],
    logs: "",
  };
  await applyPlan(plan, { dryRun: true, log: (line) => lines.push(line) });
  expect(lines).toContain(`  create ${dir}`);
  expect(existsSync(dir)).toBe(false);
  await applyPlan(plan, { dryRun: false, log: () => {} });
  if (process.platform !== "win32") expect((await stat(dir)).mode & 0o777).toBe(0o700);
});
