import pkg from "../package.json" with { type: "json" };
import type { DashboardAssets } from "./dashboard.ts";
import { readSetupState, setupCodeMessage, waitForSetupState } from "./auth/setup-file.ts";
import { join } from "node:path";
import { dataDir } from "./config.ts";
import { openDatabase } from "./db/index.ts";
import { start } from "./server.ts";
import { applyPlan, currentContext } from "./service/apply.ts";
import { installPlan, ServiceError, statusCommand, uninstallPlan } from "./service/plan.ts";
import { uninstall } from "./service/uninstall.ts";

const HELP = `Runyard ${pkg.version}: self-hosted CI runner control

Usage:
  runyard                      Start the server (the same as \`runyard serve\`)
  runyard service install      Run Runyard as a background service for this user
  runyard service uninstall    Stop and remove the service
  runyard service status       Show the service's state
  runyard setup-code           Show the code that creates the first admin
  runyard uninstall            Remove the service and this binary; --purge also deletes Runyard's data
  runyard version

Add --dry-run to install or uninstall to print what would change. uninstall refuses while
Runyard still has machines or connections, listing each and what to do, unless --force.
Settings come from RUNYARD_* environment variables; install carries them into the service.`;

/** The runyard command line. With no command it serves. */
export async function main(argv: string[], dashboard?: DashboardAssets): Promise<void> {
  const [command, sub, ...rest] = argv;
  if (!command || command === "serve") {
    await start(dashboard);
    return;
  }
  if (command === "version" || command === "--version") return console.log(pkg.version);
  if (command === "help" || command === "--help" || command === "-h") return console.log(HELP);
  if (command === "setup-code") return showSetupCode();
  // Run by an older Runyard on the one it downloaded, with RUNYARD_DATA_DIR naming a folder that
  // holds a copy of its database: proves this one runs here and can migrate it. Later versions
  // must keep the command, its exit code and its output, or updates to them are refused.
  if (command === "preflight") {
    openDatabase(join(dataDir(), "runyard.db")).$client.close();
    return console.log(pkg.version);
  }
  if (command === "uninstall") {
    const flags = [sub, ...rest].filter(Boolean) as string[];
    try {
      await uninstall(currentContext(), {
        purge: flags.includes("--purge"),
        force: flags.includes("--force"),
        dryRun: flags.includes("--dry-run"),
      });
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      console.error(error.message);
      process.exit(1);
    }
    return;
  }
  if (command === "service") {
    try {
      await service(sub, rest);
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      console.error(error.message);
      process.exit(1);
    }
    return;
  }
  console.error(`Unknown command: ${command}\n\n${HELP}`);
  process.exit(2);
}

/** `runyard setup-code`: the running server's current code, or why there isn't one. */
function showSetupCode() {
  const dir = dataDir();
  const state = readSetupState(dir);
  if (state.kind === "code") return console.log(setupCodeMessage(state));
  console.error(
    state.kind === "claimed"
      ? "Runyard already has an admin, so there's no setup code. Sign in to the dashboard instead."
      : `No setup code in ${dir}. Start Runyard, or wait a moment if it's still starting. If it keeps its data elsewhere, set RUNYARD_DATA_DIR to that directory.`,
  );
  process.exitCode = 1;
}

/** After installing the service: a fresh install's code, so nobody has to look in the log for it. */
async function announceSetupCode(dir: string) {
  const state = await waitForSetupState(dir, {
    onWait: () => console.log("\nWaiting for Runyard to start..."),
  });
  if (state.kind === "code") console.log(`\n${setupCodeMessage(state)}`);
  if (state.kind === "none")
    console.log(
      "It hasn't finished starting. Run `runyard setup-code` in a moment for the code that creates the first admin, and check the log if there still isn't one.",
    );
}

async function service(sub: string | undefined, flags: string[]) {
  const dryRun = flags.includes("--dry-run");
  const ctx = currentContext();
  if (sub === "install") {
    const plan = installPlan(ctx);
    await applyPlan(plan, { dryRun });
    if (dryRun) return;
    console.log(`\nRunyard is running as a service. Its log: ${plan.logs}`);
    if (ctx.platform === "linux") {
      console.log(
        "For the tailnet HTTPS listener, let this user fetch certificates: `sudo tailscale set --operator=$USER`.",
      );
    }
    await announceSetupCode(ctx.dataDir);
    return;
  }
  if (sub === "uninstall") {
    await applyPlan(uninstallPlan(ctx), { dryRun });
    if (!dryRun) console.log(`\nRemoved. Runyard's data stays in ${ctx.dataDir}.`);
    return;
  }
  if (sub === "status") {
    const proc = Bun.spawn(statusCommand(ctx), { stdout: "inherit", stderr: "inherit" });
    process.exitCode = await proc.exited;
    return;
  }
  throw new ServiceError("Usage: runyard service install|uninstall|status [--dry-run]");
}
