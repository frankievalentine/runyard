import { expect, test } from "bun:test";
import type { CommandResult } from "../command.ts";
import { RESTART_EXIT_CODE, serviceManager, windowsRestartCommand } from "./service-manager.ts";

/** A service manager whose commands answer from `answers`, by the first words of the command. */
function manager(platform: string, answers: Record<string, Partial<CommandResult>>) {
  const ran: string[] = [];
  const exits: number[] = [];
  const it = serviceManager({
    platform,
    uid: 501,
    pid: 4242,
    exit: (code) => void exits.push(code),
    sleep: async () => {},
    run: async (argv) => {
      const line = argv.join(" ");
      ran.push(line);
      const key = Object.keys(answers).find((k) => line.includes(k));
      return { code: 0, stdout: "", stderr: "", ...(key ? answers[key] : { code: 1 }) };
    },
  });
  return { it, ran, exits };
}

const PRINT = "gui/501/dev.runyard = {\n\tstate = running\n\tpid = 4242\n\tprogram = /x/runyard\n}";

test("launchd: only the process launchd runs is restarted, with kickstart", async () => {
  const mine = manager("darwin", { print: { stdout: PRINT }, kickstart: {} });
  expect(await mine.it.problem()).toBeNull();
  // Still here after a kickstart launchd accepted: it didn't happen.
  expect(await mine.it.restart()).toBe(
    "launchd didn't restart Runyard within a minute of being asked.",
  );
  expect(mine.ran).toEqual([
    "launchctl print gui/501/dev.runyard",
    "launchctl kickstart -k gui/501/dev.runyard",
  ]);

  const other = manager("darwin", { print: { stdout: PRINT.replace("4242", "99") } });
  expect(await other.it.problem()).toContain("isn't the one launchd runs as dev.runyard");
  expect(await manager("darwin", {}).it.problem()).toBe(
    "launchd has no dev.runyard service for this user.",
  );
  const refused = manager("darwin", { kickstart: { code: 3, stderr: "Could not find service\n" } });
  expect(await refused.it.restart()).toBe(
    "launchd refused to restart Runyard: Could not find service",
  );
});

test("systemd: exits for the unit to restart it, once the unit is seen to do that", async () => {
  const mine = manager("linux", { show: { stdout: "MainPID=4242\nRestart=on-failure\n" } });
  expect(await mine.it.problem()).toBeNull();
  expect(mine.ran).toEqual(["systemctl show runyard --property=MainPID --property=Restart"]);
  await mine.it.restart();
  expect(mine.exits).toEqual([RESTART_EXIT_CODE]);
  // Never sudo, and never a restart it would need root for.
  expect(mine.ran.join("\n")).not.toMatch(/sudo|systemctl restart/);

  const never = manager("linux", { show: { stdout: "MainPID=4242\nRestart=no\n" } });
  expect(await never.it.problem()).toContain("doesn't restart Runyard when it stops");
  const other = manager("linux", { show: { stdout: "MainPID=7\nRestart=on-failure\n" } });
  expect(await other.it.problem()).toContain("isn't the one systemd runs as runyard");
  expect(await manager("linux", {}).it.problem()).toBe("systemd has no runyard service.");
});

test("Windows: a one-time task restarts Runyard's task, then removes itself", async () => {
  const mine = manager("win32", { "Get-ScheduledTask": { stdout: "Running\r\n" }, Register: {} });
  expect(await mine.it.problem()).toBeNull();
  await mine.it.restart();
  const command = windowsRestartCommand();
  expect(mine.ran[1]).toContain(command);
  expect(command).toContain("Register-ScheduledTask -TaskName 'Runyard update'");
  expect(command).toContain("Start-ScheduledTask -TaskName 'Runyard update'");
  // What the one-time task runs, quoted once more inside its argument.
  expect(command).toContain(
    "Stop-ScheduledTask -TaskName ''Runyard''; Start-Sleep -Seconds 3; Start-ScheduledTask -TaskName ''Runyard''; Unregister-ScheduledTask -TaskName ''Runyard update'' -Confirm:$false",
  );
  expect(command).not.toContain("-RunLevel Highest");

  const stopped = manager("win32", { "Get-ScheduledTask": { stdout: "Ready\r\n" } });
  expect(await stopped.it.problem()).toContain("scheduled task isn't running this Runyard");
  const refused = manager("win32", { Register: { code: 1, stderr: "Access is denied.\r\n" } });
  expect(await refused.it.restart()).toBe(
    "Task Scheduler refused to restart Runyard: Access is denied.",
  );
});

test("other systems are refused", async () => {
  expect(await manager("freebsd", {}).it.problem()).toBe(
    "Runyard can't restart itself on freebsd.",
  );
});
