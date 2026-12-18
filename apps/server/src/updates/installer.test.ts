import { beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Database } from "bun:sqlite";
import { openDatabase, type Db } from "../db/index.ts";
import { hostSettings } from "../db/schema.ts";
import { fakeUpdateHost } from "./fake.ts";
import { DATABASE_BACKUP, UpdateInstaller } from "./installer.ts";

const LATEST = {
  version: "0.4.0",
  url: "https://github.com/frankievalentine/runyard/releases/tag/v0.4.0",
  publishedAt: null,
};
const RUNNING = "the running runyard";

let dir: string;
let db: Db;
let host: Awaited<ReturnType<typeof fakeUpdateHost>>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "runyard-update-"));
  db = openDatabase(":memory:");
  host = await fakeUpdateHost(dir);
});

const installer = (over: Partial<ConstructorParameters<typeof UpdateInstaller>[0]> = {}) =>
  new UpdateInstaller({
    db,
    fetch: host.fetch,
    run: host.run,
    current: "0.3.0",
    install: "service",
    platform: "linux",
    arch: "x64",
    binary: host.binary,
    dataDir: dir,
    manager: host.manager,
    busy: () => host.busy,
    ...over,
  });

/** Starts an update and waits until it has ended or handed over to the service manager. */
async function update(it = installer(), to = "0.4.0") {
  it.begin({ to, by: "ada", latest: LATEST });
  for (let i = 0; i < 400; i++) {
    const run = it.latest()!;
    if (run.result !== null || run.stage === "restarting") return run;
    await Bun.sleep(5);
  }
  throw new Error("The update never ended.");
}

const binary = () => readFile(host.binary, "utf8");
const beside = async () => (await readdir(dirname(host.binary))).sort();
/** Nothing an update writes is there: the binary is the old one, alone. */
async function expectUntouched() {
  expect(await binary()).toBe(RUNNING);
  expect(await beside()).toEqual(["runyard"]);
  expect(await readdir(dir)).toEqual(["bin"]);
  expect(host.restarts).toBe(0);
}

test("replaces the binary, keeps the previous one and the database, then restarts", async () => {
  db.insert(hostSettings).values({ key: "kept", value: "before the update" }).run();
  const run = await update();
  expect(run).toMatchObject({ by: "ada", from: "0.3.0", to: "0.4.0", result: null });
  expect(run.stage).toBe("restarting");
  expect(host.restarts).toBe(1);
  expect(await binary()).toBe("runyard 0.4.0");
  expect(await readFile(join(dirname(host.binary), "runyard.previous"), "utf8")).toBe(RUNNING);
  expect(await beside()).toEqual(["runyard", "runyard.previous"]);
  if (process.platform !== "win32") expect((await stat(host.binary)).mode & 0o777).toBe(0o755);

  // The database as it was, for this user only.
  const backup = join(dir, DATABASE_BACKUP);
  if (process.platform !== "win32") expect((await stat(backup)).mode & 0o777).toBe(0o600);
  const kept = new Database(backup, { readonly: true });
  expect(kept.query("SELECT value FROM host_settings WHERE key = 'kept'").get()).toEqual({
    value: "before the update",
  });
  kept.close();

  // The new binary proved itself on a copy, which is gone again.
  expect(host.ran).toHaveLength(1);
  expect(host.ran[0]!.argv.at(-1)).toBe("preflight");
  expect(host.ran[0]!.database).toBe(true);
  expect(host.ran[0]!.dataDir).not.toBe(dir);
  expect(existsSync(host.ran[0]!.dataDir!)).toBe(false);
  expect(host.requested.every((url) => url.startsWith("https://github.com/"))).toBe(true);

  // The restart: a Runyard that starts as the target version ends the record.
  const next = installer({ current: "0.4.0" });
  next.finishPending();
  expect(next.latest()).toMatchObject({ result: "succeeded", error: null, stage: null });
  expect(next.latest()!.finishedAt).not.toBeNull();
});

test("a download that doesn't match the release's checksum changes nothing", async () => {
  host.files.set(host.file, "something else entirely");
  const run = await update();
  expect(run.result).toBe("failed");
  expect(run.error).toContain("doesn't match the release's SHA-256 checksum");
  expect(run.error).toContain("Nothing was changed.");
  expect(host.ran).toHaveLength(0);
  await expectUntouched();
});

test("a release without checksums, or without this platform's file, changes nothing", async () => {
  host.files.set("SHA256SUMS", `${"0".repeat(64)}  runyard-0.4.0-darwin-arm64\n`);
  expect((await update()).error).toContain("SHA256SUMS lists no runyard-0.4.0-linux-x64");
  host.files.delete("SHA256SUMS");
  expect((await update()).error).toContain("GitHub answered 404");
  await expectUntouched();
});

test("a download that doesn't run, can't migrate the database or is another version changes nothing", async () => {
  host.preflight = { code: 1, stdout: "", stderr: "no such column: jobs.kind" };
  expect((await update()).error).toContain(
    "didn't start on a copy of the database: no such column",
  );
  host.preflight = { code: 0, stdout: "0.3.9\n", stderr: "" };
  expect((await update()).error).toContain("says it is Runyard 0.3.9, not 0.4.0");
  await expectUntouched();
  expect(existsSync(host.ran[0]!.dataDir!)).toBe(false);
});

test("refuses before downloading when the service manager can't restart it", async () => {
  host.problem = "This Runyard isn't the one systemd runs as runyard.";
  const run = await update();
  expect(run.error).toBe(
    "This Runyard isn't the one systemd runs as runyard. Nothing was changed.",
  );
  expect(host.requested).toEqual([]);
  await expectUntouched();
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "refuses when it can't write beside its binary",
  async () => {
    await chmod(dirname(host.binary), 0o555);
    try {
      expect((await update()).error).toContain("can't write to");
      expect(host.requested).toEqual([]);
    } finally {
      await chmod(dirname(host.binary), 0o755);
    }
    await expectUntouched();
  },
);

test("puts the previous binary back when the restart doesn't happen", async () => {
  host.restartFails = "launchd didn't restart Runyard within a minute of being asked.";
  const run = await update();
  expect(run.result).toBe("failed");
  expect(run.error).toBe(
    "launchd didn't restart Runyard within a minute of being asked. Runyard 0.3.0 was put back and is still running.",
  );
  expect(await binary()).toBe(RUNNING);
  expect(await beside()).toEqual(["runyard"]);
  // And it can be tried again.
  host.restartFails = null;
  expect((await update()).stage).toBe("restarting");
});

test("won't swap the binary once a change is running on a machine", async () => {
  const it = installer({ busy: () => host.requested.length > 0 });
  const run = await update(it);
  expect(run.error).toContain("A change started running on a machine during the download.");
  await expectUntouched();
});

test("only starts for the latest release, a newer one, a service install and one at a time", async () => {
  const it = installer();
  const begin =
    (to: string, latest = LATEST) =>
    () =>
      it.begin({ to, by: "ada", latest });
  expect(begin("0.5.0")).toThrow("isn't the latest release Runyard found");
  expect(() => it.begin({ to: "0.4.0", by: "ada", latest: null })).toThrow("isn't the latest");
  expect(begin("0.3.0", { ...LATEST, version: "0.3.0" })).toThrow("already at or past 0.3.0");
  expect(begin("0.2.0", { ...LATEST, version: "0.2.0" })).toThrow("already at or past 0.2.0");
  host.busy = true;
  expect(begin("0.4.0")).toThrow("A change is running on a machine");
  host.busy = false;
  for (const install of ["docker", "terminal", "source"] as const) {
    const other = installer({ install });
    expect(other.offered()).toBe(false);
    expect(() => other.begin({ to: "0.4.0", by: "ada", latest: LATEST })).toThrow(
      "Use the command",
    );
  }
  expect(installer({ platform: "freebsd" }).offered()).toBe(false);
  expect(it.latest()).toBeNull();

  await update(it);
  expect(begin("0.4.0")).toThrow("An update is already running.");
});

test("a Runyard that starts as the old version ends the record as failed", async () => {
  await update();
  const same = installer();
  same.finishPending();
  expect(same.latest()).toMatchObject({
    result: "failed",
    error: "Runyard started as 0.3.0, not 0.4.0: the update didn't finish, or was undone.",
  });
});
