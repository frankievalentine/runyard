import { Database } from "bun:sqlite";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/**
 * The current setup code, beside the database while a fresh install waits for its first
 * admin, so `runyard setup-code` and `runyard service install` can show it. Only this user
 * can read it, as with the log that also has it, and it goes once the code is used.
 */
const path = (dataDir: string) => join(dataDir, "setup-code.json");

const contents = z.object({ code: z.string(), url: z.string(), pid: z.number().int().positive() });

export function writeSetupFile(dataDir: string, code: string, url: string) {
  try {
    // The mode only applies to a new file.
    rmSync(path(dataDir), { force: true });
    writeFileSync(path(dataDir), JSON.stringify({ code, url, pid: process.pid }), { mode: 0o600 });
  } catch (error) {
    // The log has the code too.
    console.error(
      `Couldn't save the setup code for \`runyard setup-code\`: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Never throws: a file left behind holds a code that no longer works. */
export function removeSetupFile(dataDir: string) {
  try {
    rmSync(path(dataDir), { force: true });
  } catch {
    // Once there's an admin, or its server has stopped, the file is ignored.
  }
}

export type SetupState =
  | { kind: "code"; code: string; url: string }
  /** There's an admin, so no code. */
  | { kind: "claimed" }
  /** No server running on this data directory has issued a code. */
  | { kind: "none" };

export function readSetupState(dataDir: string): SetupState {
  if (hasAdmin(dataDir)) return { kind: "claimed" };
  try {
    const { code, url, pid } = contents.parse(JSON.parse(readFileSync(path(dataDir), "utf8")));
    // Codes live in the server's memory: one from a server that has stopped doesn't work.
    if (isRunning(pid)) return { kind: "code", code, url };
  } catch {
    // Not written yet, or only partly.
  }
  return { kind: "none" };
}

/** Waits for a service that was just started to issue its code, or to turn out to be claimed. */
export async function waitForSetupState(
  dataDir: string,
  options: { timeoutMs?: number; onWait?: () => void } = {},
): Promise<SetupState> {
  const until = Date.now() + (options.timeoutMs ?? 60_000);
  let state = readSetupState(dataDir);
  if (state.kind === "none") options.onWait?.();
  while (state.kind === "none" && Date.now() < until) {
    await Bun.sleep(250);
    state = readSetupState(dataDir);
  }
  return state;
}

export function setupCodeMessage({ code, url }: { code: string; url: string }) {
  return `No admin yet. Open ${url} and enter this setup code to create one:\n\n    ${code}\n`;
}

/** Reads only: opening the database as the server does would migrate it. */
function hasAdmin(dataDir: string): boolean {
  const file = join(dataDir, "runyard.db");
  if (!existsSync(file)) return false;
  let sqlite: Database | undefined;
  try {
    sqlite = new Database(file, { readonly: true });
    return sqlite.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get() !== null;
  } catch {
    // Being created: no tables yet.
    return false;
  } finally {
    sqlite?.close();
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Running, as another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
