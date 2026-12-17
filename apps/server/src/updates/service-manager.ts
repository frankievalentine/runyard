import type { CommandRunner } from "../command.ts";
import { LAUNCHD_LABEL, SERVICE_NAME, WINDOWS_TASK } from "../service/plan.ts";

/**
 * The service manager that keeps this Runyard running, as far as an update needs it: launchd,
 * systemd or Windows' Task Scheduler. Everything runs as this user, never with sudo.
 */
export type ServiceManager = {
  /** Why this process can't be restarted through its service manager, or null when it can. */
  problem(): Promise<string | null>;
  /**
   * Restarts Runyard. On success this process is stopped, so the promise never settles; it
   * resolves, with the reason, only when the restart didn't happen.
   */
  restart(): Promise<string>;
};

/** How long a restart that was asked for may take before it counts as not having happened. */
const RESTART_MS = 60_000;
/** The exit code that asks systemd to start Runyard again (EX_TEMPFAIL): any failure would do. */
export const RESTART_EXIT_CODE = 75;
export const WINDOWS_RESTART_TASK = `${WINDOWS_TASK} update`;

type Options = {
  platform: string;
  run: CommandRunner;
  uid: number;
  pid: number;
  exit?: (code: number) => void;
  sleep?: (ms: number) => Promise<unknown>;
  /** The LaunchAgent's label. */
  label?: string;
};

export function serviceManager(options: Options): ServiceManager {
  if (options.platform === "darwin") return launchd(options);
  if (options.platform === "linux") return systemd(options);
  if (options.platform === "win32") return taskScheduler(options);
  return {
    problem: async () => `Runyard can't restart itself on ${options.platform}.`,
    restart: async () => `Runyard can't restart itself on ${options.platform}.`,
  };
}

const stillRunning = (who: string) =>
  `${who} didn't restart Runyard within a minute of being asked.`;

/** macOS: `launchctl kickstart -k` has launchd stop this process and start the service again. */
function launchd({ run, uid, pid, sleep = Bun.sleep, label = LAUNCHD_LABEL }: Options) {
  const target = `gui/${uid}/${label}`;
  return {
    async problem() {
      const shown = await run(["launchctl", "print", target]);
      if (shown.code !== 0) return `launchd has no ${label} service for this user.`;
      const running = /^\s*pid = (\d+)\s*$/m.exec(shown.stdout)?.[1];
      if (Number(running) !== pid)
        return `This Runyard isn't the one launchd runs as ${label}, so launchd can't restart it.`;
      return null;
    },
    async restart() {
      const asked = await run(["launchctl", "kickstart", "-k", target]);
      if (asked.code !== 0)
        return `launchd refused to restart Runyard: ${(asked.stderr || asked.stdout).trim()}`;
      await sleep(RESTART_MS);
      return stillRunning("launchd");
    },
  };
}

/**
 * Linux: restarting a system unit needs root, which Runyard never asks for. The unit restarts
 * Runyard when it exits with a failure, so it exits; `problem` checks the unit says so first.
 */
function systemd({ run, pid, exit = (code) => process.exit(code), sleep = Bun.sleep }: Options) {
  return {
    async problem() {
      const shown = await run([
        "systemctl",
        "show",
        SERVICE_NAME,
        "--property=MainPID",
        "--property=Restart",
      ]);
      if (shown.code !== 0) return `systemd has no ${SERVICE_NAME} service.`;
      const value = (key: string) => new RegExp(`^${key}=(.*)$`, "m").exec(shown.stdout)?.[1];
      if (Number(value("MainPID")) !== pid)
        return `This Runyard isn't the one systemd runs as ${SERVICE_NAME}, so systemd can't restart it.`;
      if (!["on-failure", "always"].includes(value("Restart") ?? ""))
        return `The ${SERVICE_NAME} unit doesn't restart Runyard when it stops. Run \`runyard service install\` again, then update.`;
      return null;
    },
    async restart() {
      exit(RESTART_EXIT_CODE);
      await sleep(RESTART_MS);
      return stillRunning("systemd");
    },
  };
}

const powershell = (command: string) => [
  "powershell.exe",
  "-NoProfile",
  "-NonInteractive",
  "-Command",
  command,
];
const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** What the one-time task runs: stop Runyard's task, start it again, then remove itself. */
export function windowsRestartCommand(): string {
  const restart = [
    `Stop-ScheduledTask -TaskName ${psQuote(WINDOWS_TASK)}`,
    "Start-Sleep -Seconds 3",
    `Start-ScheduledTask -TaskName ${psQuote(WINDOWS_TASK)}`,
    `Unregister-ScheduledTask -TaskName ${psQuote(WINDOWS_RESTART_TASK)} -Confirm:$false`,
  ].join("; ");
  return [
    `$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${psQuote(`-NoProfile -NonInteractive -WindowStyle Hidden -Command "${restart}"`)}`,
    `Register-ScheduledTask -TaskName ${psQuote(WINDOWS_RESTART_TASK)} -Action $action -Force | Out-Null`,
    `Start-ScheduledTask -TaskName ${psQuote(WINDOWS_RESTART_TASK)}`,
  ].join("; ");
}

/**
 * Windows: stopping Runyard's task ends everything it started, so the restart is handed to a
 * one-time task of its own, which Task Scheduler runs outside this process.
 */
function taskScheduler({ run, sleep = Bun.sleep }: Options) {
  return {
    async problem() {
      const shown = await run(
        powershell(`(Get-ScheduledTask -TaskName ${psQuote(WINDOWS_TASK)}).State`),
      );
      if (shown.code !== 0 || shown.stdout.trim() !== "Running")
        return `The ${WINDOWS_TASK} scheduled task isn't running this Runyard, so it can't restart it.`;
      return null;
    },
    async restart() {
      const asked = await run(powershell(windowsRestartCommand()));
      if (asked.code !== 0)
        return `Task Scheduler refused to restart Runyard: ${(asked.stderr || asked.stdout).trim()}`;
      await sleep(RESTART_MS);
      return stillRunning("Task Scheduler");
    },
  };
}
