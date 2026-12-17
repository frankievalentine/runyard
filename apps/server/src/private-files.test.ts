import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "./db/index.ts";
import { preparePrivateDir } from "./private-files.ts";

const mode = async (path: string) => ((await stat(path)).mode & 0o777).toString(8);
const temp = () => mkdtemp(join(tmpdir(), "runyard-private-"));
/** Windows has no such modes. */
const posix = test.skipIf(process.platform === "win32");

posix("creates the data directory for this user only", async () => {
  const dir = join(await temp(), "runyard");
  await preparePrivateDir(dir, "/elsewhere");
  expect(await mode(dir)).toBe("700");
});

posix("restricts a default directory and log that launchd made", async () => {
  const dir = join(await temp(), "Runyard");
  await mkdir(dir);
  await chmod(dir, 0o744);
  await writeFile(join(dir, "runyard.log"), "", { mode: 0o644 });
  await preparePrivateDir(dir, dir);
  expect(await mode(dir)).toBe("700");
  expect(await mode(join(dir, "runyard.log"))).toBe("600");
});

posix("leaves the mode of a directory someone chose", async () => {
  const dir = await temp();
  await chmod(dir, 0o750);
  await preparePrivateDir(dir, "/elsewhere");
  expect(await mode(dir)).toBe("750");
});

posix("keeps a new database and its write-ahead log to this user", async () => {
  const path = join(await temp(), "runyard.db");
  const db = openDatabase(path);
  for (const file of [path, `${path}-wal`, `${path}-shm`]) expect(await mode(file)).toBe("600");
  db.$client.close();
});

posix("restricts an existing database that others could read", async () => {
  const path = join(await temp(), "runyard.db");
  const first = openDatabase(path);
  for (const file of [path, `${path}-wal`, `${path}-shm`]) await chmod(file, 0o644);
  const second = openDatabase(path);
  for (const file of [path, `${path}-wal`, `${path}-shm`]) expect(await mode(file)).toBe("600");
  second.$client.close();
  first.$client.close();
});
