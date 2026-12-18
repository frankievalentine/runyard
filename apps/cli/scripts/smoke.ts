/**
 * Starts dist/runyard against a throwaway data directory on a free port and
 * checks that the API and the embedded dashboard answer. Stops only the
 * process it started.
 */
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const binary = resolve(import.meta.dir, "../dist/runyard");
const dataDir = await mkdtemp(join(tmpdir(), "runyard-smoke-"));
const port = Bun.serve({ port: 0, fetch: () => new Response() });
const { port: free } = port;
await port.stop();

const child = Bun.spawn([binary], {
  // CI never calls the real Tailscale CLI: the listener is off and the CLI path
  // points nowhere, which also proves Runyard keeps serving without Tailscale.
  env: {
    ...process.env,
    RUNYARD_DATA_DIR: dataDir,
    RUNYARD_PORT: String(free),
    RUNYARD_TAILNET: "off",
    RUNYARD_WEBHOOKS: "off",
    RUNYARD_TAILSCALE: join(dataDir, "no-tailscale"),
  },
  stdout: "inherit",
  stderr: "inherit",
});

try {
  const base = `http://127.0.0.1:${free}`;
  const health = await waitFor(`${base}/api/health`);
  const { ok } = (await health.json()) as { ok: boolean };
  if (!ok) throw new Error("/api/health did not report ok.");
  const page = await fetch(`${base}/machines/example`);
  if (!(await page.text()).includes('<div id="root">'))
    throw new Error("The dashboard was not served.");
  // The command that shows a fresh install's setup code, once the server has issued it.
  let code = "";
  for (let attempt = 0; attempt < 40 && !code; attempt++) {
    const shown = Bun.spawnSync([binary, "setup-code"], {
      env: { ...process.env, RUNYARD_DATA_DIR: dataDir },
    });
    if (shown.exitCode === 0) code = shown.stdout.toString();
    else await Bun.sleep(250);
  }
  if (!/[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/.test(code) || !code.includes(base))
    throw new Error(`runyard setup-code didn't show the code and address:\n${code}`);
  if (process.platform !== "win32") {
    for (const file of ["runyard.db", "runyard.db-wal", "runyard.db-shm", "setup-code.json"]) {
      const mode = (await stat(join(dataDir, file))).mode & 0o777;
      if (mode !== 0o600) throw new Error(`${file} has mode ${mode.toString(8)}, not 600.`);
    }
  }
  // Uninstalling, as a dry run: it plans every step and changes nothing.
  const dry = Bun.spawnSync([binary, "uninstall", "--dry-run", "--purge"], {
    env: { ...process.env, RUNYARD_DATA_DIR: dataDir },
  });
  const said = dry.stdout.toString();
  if (
    dry.exitCode !== 0 ||
    !said.includes("Nothing was changed") ||
    !(await Bun.file(binary).exists())
  )
    throw new Error(`runyard uninstall --dry-run misbehaved:\n${said}${dry.stderr.toString()}`);
  console.log("Smoke test passed.");
} finally {
  child.kill();
  await child.exited;
  await rm(dataDir, { recursive: true, force: true });
}

async function waitFor(url: string): Promise<Response> {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (child.exitCode !== null) throw new Error(`runyard exited with code ${child.exitCode}.`);
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(250);
  }
  throw new Error(`${url} did not answer within 10 seconds.`);
}
