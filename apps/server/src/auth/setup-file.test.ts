import { beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../db/index.ts";
import {
  readSetupState,
  removeSetupFile,
  setupCodeMessage,
  waitForSetupState,
  writeSetupFile,
} from "./setup-file.ts";
import { SetupCode } from "./setup.ts";
import { createUser } from "./users.ts";

const CODE = "Q481-TKXH-YPQV";
const URL = "https://yard.example.ts.net:7443/";
let dir: string;
const file = () => join(dir, "setup-code.json");

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "runyard-setup-file-"));
});

test("shows the running server's code and address, from a file only this user can read", async () => {
  openDatabase(join(dir, "runyard.db")).$client.close();
  expect(readSetupState(dir)).toEqual({ kind: "none" });
  // A file already there, readable by others, is replaced rather than written into.
  await writeFile(file(), "{}", { mode: 0o644 });
  writeSetupFile(dir, CODE, URL);
  expect(readSetupState(dir)).toEqual({ kind: "code", code: CODE, url: URL });
  if (process.platform !== "win32") expect((await stat(file())).mode & 0o777).toBe(0o600);
  expect(setupCodeMessage({ code: CODE, url: URL })).toContain(`Open ${URL}`);
});

test("ignores a code whose server has stopped, and a half-written file", async () => {
  const stopped = Bun.spawn([process.execPath, "--version"], { stdout: "ignore" });
  await stopped.exited;
  await writeFile(file(), JSON.stringify({ code: CODE, url: URL, pid: stopped.pid }));
  expect(readSetupState(dir)).toEqual({ kind: "none" });
  await writeFile(file(), '{"code":"Q4');
  expect(readSetupState(dir)).toEqual({ kind: "none" });
});

test("an install with an admin has no code, even with a file left behind", async () => {
  const db = openDatabase(join(dir, "runyard.db"));
  writeSetupFile(dir, CODE, URL);
  await createUser(db, { username: "ada", password: "a long enough password", role: "admin" });
  // Read while the server has the database open, as after reinstalling the service.
  expect(readSetupState(dir)).toEqual({ kind: "claimed" });
  db.$client.close();
  expect(readSetupState(dir)).toEqual({ kind: "claimed" });
});

test("using the code removes the file, and issuing another writes it again", () => {
  const codes: string[] = [];
  const setup = new SetupCode(
    (code) => {
      codes.push(code);
      writeSetupFile(dir, code, URL);
    },
    () => removeSetupFile(dir),
  );
  setup.issue();
  setup.consume();
  expect(existsSync(file())).toBe(false);
  setup.issue();
  expect(readSetupState(dir)).toMatchObject({ code: codes[1] });
});

test("installing waits for the service to issue its code, and gives up in the end", async () => {
  let waits = 0;
  const onWait = () => void waits++;
  setTimeout(() => writeSetupFile(dir, CODE, URL), 50);
  expect(await waitForSetupState(dir, { timeoutMs: 5000, onWait })).toMatchObject({ code: CODE });
  expect(waits).toBe(1);
  removeSetupFile(dir);
  expect(await waitForSetupState(dir, { timeoutMs: 10 })).toEqual({ kind: "none" });
});
