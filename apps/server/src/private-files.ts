import { chmodSync, closeSync, existsSync, openSync } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { dataDir } from "./config.ts";

/**
 * Makes the data directory, and keeps it and the log to this user. `mkdir`'s mode only
 * applies to a directory it creates, so the default directory is restricted again here:
 * up to 0.3.0 launchd created it, as 744, to put the service's log in. A directory chosen
 * with `RUNYARD_DATA_DIR` keeps the mode it was given.
 */
export async function preparePrivateDir(
  dir: string,
  defaultDir = dataDir({ ...process.env, RUNYARD_DATA_DIR: undefined }),
) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform === "win32") return;
  if (resolve(dir) === resolve(defaultDir)) await restrict(dir, 0o700);
  // launchd creates the log, readable by everyone.
  const log = join(dir, "runyard.log");
  if (existsSync(log)) await restrict(log, 0o600);
}

async function restrict(path: string, mode: number) {
  await chmod(path, mode).catch((error: unknown) => warn(path, error));
}

/**
 * Keeps a SQLite database to this user, creating it empty if needed. SQLite gives the
 * `-wal` and `-shm` files it makes the database's own mode; ones already there are
 * restricted too.
 */
export function restrictDatabase(path: string) {
  if (process.platform === "win32") return;
  closeSync(openSync(path, "a", 0o600));
  for (const file of [path, `${path}-wal`, `${path}-shm`]) {
    if (!existsSync(file)) continue;
    try {
      chmodSync(file, 0o600);
    } catch (error) {
      warn(file, error);
    }
  }
}

/** Some mounted filesystems don't take modes; Runyard still starts on them. */
function warn(path: string, error: unknown) {
  console.error(
    `Couldn't restrict ${path} to this user: ${error instanceof Error ? error.message : String(error)}`,
  );
}
