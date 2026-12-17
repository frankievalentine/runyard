import { expect, test } from "bun:test";
import { createUser } from "../auth/users.ts";
import { body, send, sessionCookie, testApp } from "../testing.ts";
import type { UpdateStatus } from "../updates/checker.ts";
import type { UpdateView } from "./updates.ts";

const PASSWORD = "correct horse battery";
const RELEASE = {
  tag_name: "v0.4.0",
  html_url: "https://github.com/frankievalentine/runyard/releases/tag/v0.4.0",
  published_at: "2026-11-20T10:00:00Z",
};

async function signedIn() {
  const t = await testApp();
  const res = await send(t.app, "POST", "/api/setup", {
    code: t.codes[0],
    username: "admin",
    password: PASSWORD,
  });
  await createUser(t.deps.db, { username: "viewer", password: PASSWORD, role: "viewer" });
  const viewer = sessionCookie(
    await send(t.app, "POST", "/api/login", { username: "viewer", password: PASSWORD }),
  );
  return { ...t, admin: sessionCookie(res), viewer };
}

test("reports nothing to update until a check finds a newer release", async () => {
  const { app, admin, release } = await signedIn();
  const before = await body<UpdateStatus>(
    send(app, "GET", "/api/updates", undefined, { Cookie: admin }),
  );
  expect(before).toMatchObject({ current: "0.3.0", enabled: true, latest: null, available: false });

  release.latest = RELEASE;
  const after = await body<UpdateStatus>(
    send(app, "POST", "/api/updates/check", undefined, { Cookie: admin }),
  );
  expect(after.latest).toEqual({
    version: "0.4.0",
    url: RELEASE.html_url,
    publishedAt: RELEASE.published_at,
  });
  expect(after.available).toBe(true);
  expect(after.steps?.command).toContain("'/home/runner/.local/bin/runyard' service install");
});

test("the same release isn't an update", async () => {
  const { app, admin, release } = await signedIn();
  release.latest = { ...RELEASE, tag_name: "v0.3.0" };
  const status = await body<UpdateStatus>(
    send(app, "POST", "/api/updates/check", undefined, { Cookie: admin }),
  );
  expect(status).toMatchObject({ available: false, steps: null, error: null });
});

test("keeps the last answer when a check fails", async () => {
  const { app, admin, release } = await signedIn();
  release.latest = RELEASE;
  await send(app, "POST", "/api/updates/check", undefined, { Cookie: admin });
  release.latest = null;
  const status = await body<UpdateStatus>(
    send(app, "POST", "/api/updates/check", undefined, { Cookie: admin }),
  );
  expect(status.latest?.version).toBe("0.4.0");
  expect(status.error).toContain("no published Runyard release");
});

test("ignores a release link that isn't on GitHub", async () => {
  const { app, admin, release } = await signedIn();
  release.latest = { ...RELEASE, html_url: "https://example.com/runyard" };
  const status = await body<UpdateStatus>(
    send(app, "POST", "/api/updates/check", undefined, { Cookie: admin }),
  );
  expect(status.latest).toBeNull();
  expect(status.error).not.toBeNull();
});

test("the daily check stops when an admin turns it off", async () => {
  const { app, admin, release, updates, clock } = await signedIn();
  release.latest = RELEASE;
  const off = await body<UpdateStatus>(
    send(app, "PUT", "/api/updates/settings", { enabled: false }, { Cookie: admin }),
  );
  expect(off.enabled).toBe(false);
  await updates.tick();
  expect(updates.status().checkedAt).toBeNull();

  await send(app, "PUT", "/api/updates/settings", { enabled: true }, { Cookie: admin });
  await updates.tick();
  expect(updates.status().checkedAt).toBe(clock.now);
  // Not again within a day.
  release.latest = { ...RELEASE, tag_name: "v0.5.0" };
  clock.now += 60 * 60_000;
  await updates.tick();
  expect(updates.status().latest?.version).toBe("0.4.0");
  clock.now += 24 * 60 * 60_000;
  await updates.tick();
  expect(updates.status().latest?.version).toBe("0.5.0");
});

test("viewers can see the version but not check or change the setting", async () => {
  const { app, viewer } = await signedIn();
  expect((await send(app, "GET", "/api/updates")).status).toBe(401);
  expect((await send(app, "GET", "/api/updates", undefined, { Cookie: viewer })).status).toBe(200);
  expect(
    (await send(app, "POST", "/api/updates/check", undefined, { Cookie: viewer })).status,
  ).toBe(403);
  expect(
    (await send(app, "PUT", "/api/updates/settings", { enabled: false }, { Cookie: viewer }))
      .status,
  ).toBe(403);
});

test("an admin updates to the release they confirmed, and it's recorded as theirs", async () => {
  const { app, admin, release, updateHost } = await signedIn();
  release.latest = RELEASE;
  const checked = await body<UpdateView>(
    send(app, "POST", "/api/updates/check", undefined, { Cookie: admin }),
  );
  expect(checked).toMatchObject({ oneClick: true, run: null });

  // A dialog left open since an older release was the latest.
  const stale = await send(
    app,
    "POST",
    "/api/updates/install",
    { version: "0.3.5" },
    { Cookie: admin },
  );
  expect(stale.status).toBe(400);
  expect((await stale.json()) as { error: string }).toEqual({
    error: "0.3.5 isn't the latest release Runyard found. Check again, then update.",
  });

  const started = await send(
    app,
    "POST",
    "/api/updates/install",
    { version: "0.4.0" },
    { Cookie: admin },
  );
  expect(started.status).toBe(202);
  expect(((await started.json()) as UpdateView).run).toMatchObject({
    by: "admin",
    from: "0.3.0",
    to: "0.4.0",
    result: null,
  });
  for (let i = 0; i < 400 && updateHost.restarts === 0; i++) await Bun.sleep(5);
  const during = await body<UpdateView>(
    send(app, "GET", "/api/updates", undefined, { Cookie: admin }),
  );
  expect(during.run?.stage).toBe("restarting");
  const again = await send(
    app,
    "POST",
    "/api/updates/install",
    { version: "0.4.0" },
    { Cookie: admin },
  );
  expect(again.status).toBe(400);
});

test("only an admin can update, and viewers see how the last one went", async () => {
  const { app, admin, viewer, release, updateHost } = await signedIn();
  release.latest = RELEASE;
  await send(app, "POST", "/api/updates/check", undefined, { Cookie: admin });
  const install = (Cookie?: string) =>
    send(app, "POST", "/api/updates/install", { version: "0.4.0" }, Cookie ? { Cookie } : {});
  expect((await install()).status).toBe(401);
  expect((await install(viewer)).status).toBe(403);
  expect(updateHost.requested).toEqual([]);

  updateHost.problem = "systemd has no runyard service.";
  await install(admin);
  let seen: UpdateView | undefined;
  for (let i = 0; i < 400 && !seen?.run?.result; i++) {
    await Bun.sleep(5);
    seen = await body<UpdateView>(send(app, "GET", "/api/updates", undefined, { Cookie: viewer }));
  }
  expect(seen?.run).toMatchObject({
    result: "failed",
    error: "systemd has no runyard service. Nothing was changed.",
  });
});
