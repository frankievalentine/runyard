import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CommandResult, CommandRunner } from "../command.ts";
import type { Fetch } from "../github/client.ts";
import { RELEASE_DOWNLOADS } from "./installer.ts";
import type { ServiceManager } from "./service-manager.ts";

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/**
 * A Runyard host for update tests: a binary in `dir`, a GitHub release to download, the
 * downloaded binary's answers and a service manager, all fakes that tests change. Nothing is
 * fetched, run or restarted.
 */
export async function fakeUpdateHost(dir: string, version = "0.4.0") {
  const binary = join(dir, "bin", "runyard");
  await mkdir(dirname(binary), { recursive: true });
  await writeFile(binary, "the running runyard", { mode: 0o755 });
  const file = `runyard-${version}-linux-x64`;
  const bytes = new TextEncoder().encode(`runyard ${version}`);
  const state = {
    binary,
    version,
    file,
    /** The release's files by name; tests change or remove them. */
    files: new Map<string, string | Uint8Array>([
      ["SHA256SUMS", `${sha256(bytes)}  ${file}\n`],
      [file, bytes],
    ]),
    requested: [] as string[],
    /** What the downloaded binary answers to `preflight`. */
    preflight: { code: 0, stdout: `${version}\n`, stderr: "" } as CommandResult,
    /** Each run of the download: its arguments, and whether it was given a database copy. */
    ran: [] as { argv: string[]; dataDir: string | undefined; database: boolean }[],
    /** Why the service manager can't restart this Runyard, if it can't. */
    problem: null as string | null,
    /** Why a restart that was asked for didn't happen; null stops the process, as a real one does. */
    restartFails: null as string | null,
    restarts: 0,
    busy: false,
  };
  // The functions read `state`, so what a test changes on the returned host takes effect.
  const host = Object.assign(state, {
    fetch: (async (request) => {
      state.requested.push(request.url);
      const prefix = `${RELEASE_DOWNLOADS}/v${version}/`;
      const found = request.url.startsWith(prefix)
        ? state.files.get(request.url.slice(prefix.length))
        : undefined;
      return found === undefined ? new Response("Not Found", { status: 404 }) : new Response(found);
    }) as Fetch,
    run: (async (argv, options) => {
      const dataDir = options?.env?.RUNYARD_DATA_DIR;
      state.ran.push({
        argv: [...argv],
        dataDir,
        database: dataDir !== undefined && existsSync(join(dataDir, "runyard.db")),
      });
      return state.preflight;
    }) as CommandRunner,
    manager: {
      problem: async () => state.problem,
      restart: () => {
        state.restarts++;
        return state.restartFails === null
          ? new Promise<string>(() => {})
          : Promise.resolve(state.restartFails);
      },
    } as ServiceManager,
  });
  return host;
}
