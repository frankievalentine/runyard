import {
  checksumFor,
  isNewerVersion,
  releaseAsset,
  type InstallKind,
  type UpdateRun,
  type UpdateStage,
} from "@runyard/core";
import { desc, eq, isNull } from "drizzle-orm";
import { access, chmod, constants, copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { UserError } from "../auth/users.ts";
import type { CommandRunner } from "../command.ts";
import type { Db } from "../db/index.ts";
import { hostUpdates } from "../db/schema.ts";
import type { Fetch } from "../github/client.ts";
import type { Release } from "./checker.ts";
import type { ServiceManager } from "./service-manager.ts";

/** Where a release's files are, as the installers download them. */
export const RELEASE_DOWNLOADS = "https://github.com/frankievalentine/runyard/releases/download";
/** The database as it was before the last update, in the data directory. */
export const DATABASE_BACKUP = "runyard.db.before-update";
/** Several times a real binary: a download that grows past it is refused. */
const MAX_BYTES = 400 * 1024 * 1024;
const DOWNLOAD_MS = 10 * 60_000;
const PREFLIGHT_MS = 60_000;

/** A reason the update stopped, in words for the admin who asked. */
class UpdateError extends Error {}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Updates a Runyard that runs as a service, when an admin asks from the dashboard. The rules are
 * in docs/PLAN.md under Updating Runyard itself: nothing changes until the download matches the
 * release's checksum, runs, and migrates a copy of the database; the previous binary and the
 * database as it was are kept; the service manager does the restart.
 */
export class UpdateInstaller {
  private stage: UpdateStage | null = null;
  private active: number | null = null;
  private readonly now: () => number;

  constructor(
    private readonly deps: {
      db: Db;
      fetch: Fetch;
      /** Runs the downloaded binary. */
      run: CommandRunner;
      current: string;
      install: InstallKind;
      platform: string;
      arch: string;
      /** The running runyard's path, which the update replaces. */
      binary: string;
      dataDir: string;
      manager: ServiceManager;
      /** Whether a review's changes are running on a machine. */
      busy: () => boolean;
      now?: () => number;
    },
  ) {
    this.now = deps.now ?? Date.now;
  }

  /** Whether the dashboard offers the update, rather than only the command to run on the host. */
  offered(): boolean {
    const { install, platform, arch } = this.deps;
    return install === "service" && releaseAsset("0.0.0", platform, arch) !== null;
  }

  /** The last update, with where it is while it runs. */
  latest(): UpdateRun | null {
    const row = this.deps.db.select().from(hostUpdates).orderBy(desc(hostUpdates.id)).get();
    if (!row) return null;
    return {
      id: row.id,
      by: row.by,
      from: row.fromVersion,
      to: row.toVersion,
      startedAt: row.startedAt.getTime(),
      finishedAt: row.finishedAt?.getTime() ?? null,
      result: row.result,
      error: row.error,
      stage: row.id === this.active ? this.stage : null,
    };
  }

  /**
   * Starts an update to `to`, the version the admin confirmed, and returns its record. Refuses
   * unless that is the latest release Runyard read from GitHub and newer than what runs.
   */
  begin(input: { to: string; by: string; latest: Release | null }): UpdateRun {
    const { current, db } = this.deps;
    if (!this.offered())
      throw new UserError("This Runyard isn't updated from the dashboard. Use the command.");
    if (this.active !== null) throw new UserError("An update is already running.");
    if (!input.latest || input.latest.version !== input.to)
      throw new UserError(
        `${input.to} isn't the latest release Runyard found. Check again, then update.`,
      );
    if (!isNewerVersion(current, input.to))
      throw new UserError(`Runyard ${current} is already at or past ${input.to}.`);
    if (!releaseAsset(input.to, this.deps.platform, this.deps.arch))
      throw new UserError(`There's no ${input.to} build for this machine.`);
    if (this.deps.busy())
      throw new UserError("A change is running on a machine. Update once it has finished.");
    const row = db
      .insert(hostUpdates)
      .values({
        by: input.by,
        fromVersion: current,
        toVersion: input.to,
        startedAt: new Date(this.now()),
      })
      .returning({ id: hostUpdates.id })
      .get();
    this.active = row.id;
    this.stage = "checking";
    console.log(`Update from ${current} to ${input.to} started by ${input.by}.`);
    void this.carryOut(row.id, input.to);
    return this.latest()!;
  }

  /**
   * At startup: ends a record a restart left open. Runyard being the version it aimed for is
   * the update having worked; anything else means the old version is still the one running.
   */
  finishPending() {
    const { db, current } = this.deps;
    for (const row of db.select().from(hostUpdates).where(isNull(hostUpdates.result)).all()) {
      if (row.toVersion === current) this.finish(row.id, "succeeded", null);
      else
        this.finish(
          row.id,
          "failed",
          `Runyard started as ${current}, not ${row.toVersion}: the update didn't finish, or was undone.`,
        );
    }
  }

  private finish(id: number, result: "succeeded" | "failed", error: string | null) {
    this.deps.db
      .update(hostUpdates)
      .set({ result, error, finishedAt: new Date(this.now()) })
      .where(eq(hostUpdates.id, id))
      .run();
    console.log(
      result === "succeeded" ? `Runyard is updated to ${this.deps.current}.` : `Update: ${error}`,
    );
  }

  private async carryOut(id: number, to: string) {
    const { binary, platform, arch, manager, current, dataDir } = this.deps;
    const ext = platform === "win32" ? ".exe" : "";
    const dir = dirname(binary);
    const download = join(dir, `runyard.update${ext}`);
    const previous = join(dir, `runyard.previous${ext}`);
    let swapped = false;
    // A folder only this user can enter, for the copies of the database.
    let work: string | undefined;
    try {
      const problem = await manager.problem();
      if (problem) throw new UpdateError(problem);
      await access(dir, constants.W_OK).catch(() => {
        throw new UpdateError(`Runyard can't write to ${dir}, where its binary is.`);
      });
      await access(binary, constants.W_OK).catch(() => {
        throw new UpdateError(`Runyard can't replace ${binary}.`);
      });

      this.stage = "downloading";
      const file = releaseAsset(to, platform, arch)!;
      const expected = checksumFor(await this.text(`${RELEASE_DOWNLOADS}/v${to}/SHA256SUMS`), file);
      if (!expected) throw new UpdateError(`The release's SHA256SUMS lists no ${file}.`);
      const actual = await this.save(`${RELEASE_DOWNLOADS}/v${to}/${file}`, download);

      this.stage = "verifying";
      if (actual !== expected)
        throw new UpdateError(`${file} doesn't match the release's SHA-256 checksum.`);
      if (platform !== "win32") await chmod(download, 0o755);

      this.stage = "backing-up";
      work = await mkdtemp(join(dataDir, "update-check-"));
      const kept = await this.preflight(download, to, work);

      this.stage = "installing";
      if (this.deps.busy())
        throw new UpdateError("A change started running on a machine during the download.");
      // Renaming works on a running program on every system; Windows refuses to overwrite one.
      // The previous binary and the database it wrote are kept as a pair, replacing the last.
      await rm(previous, { force: true });
      await rename(kept, join(dataDir, DATABASE_BACKUP));
      await rename(binary, previous);
      swapped = true;
      await rename(download, binary);
      // Before the restart stops this process, which would leave the copies behind.
      await rm(work, { recursive: true, force: true });
      work = undefined;

      this.stage = "restarting";
      console.log(`Runyard ${to} is in place. Restarting.`);
      throw new UpdateError(await manager.restart());
    } catch (error) {
      let outcome = "Nothing was changed.";
      if (swapped) {
        // The previous binary goes back, so the next start is the version still running.
        try {
          await rm(binary, { force: true });
          await rename(previous, binary);
          outcome = `Runyard ${current} was put back and is still running.`;
        } catch (restoring) {
          outcome = `Runyard ${current} is still running, but putting its binary back failed (${message(restoring)}): move ${previous} to ${binary} by hand.`;
        }
      }
      await rm(download, { force: true }).catch(() => {});
      if (!(error instanceof UpdateError)) console.error(error);
      this.finish(id, "failed", `${message(error)} ${outcome}`);
    } finally {
      if (work) await rm(work, { recursive: true, force: true }).catch(() => {});
      this.stage = null;
      this.active = null;
    }
  }

  /**
   * Copies the database as it is now into `work`, then has the new binary open and migrate a
   * second copy. Returns the first: an older Runyard refuses a database a newer one migrated,
   * so it is the way back, kept once the binary is replaced.
   */
  private async preflight(download: string, to: string, work: string): Promise<string> {
    const { db, run } = this.deps;
    const kept = join(work, DATABASE_BACKUP);
    db.$client.query("VACUUM INTO ?").run(kept);
    await chmod(kept, 0o600);
    const copy = join(work, "data");
    await mkdir(copy, { mode: 0o700 });
    await copyFile(kept, join(copy, "runyard.db"));
    const tried = await run([download, "preflight"], {
      env: { RUNYARD_DATA_DIR: copy },
      timeoutMs: PREFLIGHT_MS,
    });
    if (tried.code !== 0)
      throw new UpdateError(
        `Runyard ${to} didn't start on a copy of the database: ${(tried.stderr || tried.stdout).trim() || `exit ${tried.code}`}.`,
      );
    if (tried.stdout.trim() !== to)
      throw new UpdateError(
        `The download says it is Runyard ${tried.stdout.trim() || "of no version"}, not ${to}.`,
      );
    return kept;
  }

  private request(url: string) {
    return this.deps.fetch(
      new Request(url, {
        headers: { "user-agent": `runyard/${this.deps.current}` },
        signal: AbortSignal.timeout(DOWNLOAD_MS),
      }),
    );
  }

  private async text(url: string): Promise<string> {
    const response = await this.request(url);
    if (!response.ok) throw new UpdateError(`GitHub answered ${response.status} for ${url}.`);
    return response.text();
  }

  /** Downloads to `path` and returns the bytes' SHA-256. */
  private async save(url: string, path: string): Promise<string> {
    const response = await this.request(url);
    if (!response.ok || !response.body)
      throw new UpdateError(`GitHub answered ${response.status} for ${url}.`);
    const hash = new Bun.CryptoHasher("sha256");
    const writer = Bun.file(path).writer();
    let bytes = 0;
    try {
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > MAX_BYTES) throw new UpdateError("The download is far larger than a runyard.");
        hash.update(chunk);
        await writer.write(chunk);
      }
    } finally {
      await writer.end();
    }
    return hash.digest("hex");
  }
}
