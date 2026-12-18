import { describe, expect, test } from "vite-plus/test";
import { checksumFor, isNewerVersion, releaseAsset, updateSteps } from "../src/index.ts";

describe("isNewerVersion", () => {
  test("compares each part as a number", () => {
    expect(isNewerVersion("0.3.0", "0.4.0")).toBe(true);
    expect(isNewerVersion("0.9.0", "0.10.0")).toBe(true);
    expect(isNewerVersion("1.0.0", "0.10.0")).toBe(false);
    expect(isNewerVersion("0.3.0", "0.3.0")).toBe(false);
  });

  test("takes a tag's leading v", () => {
    expect(isNewerVersion("0.3.0", "v0.3.1")).toBe(true);
  });

  test("puts a prerelease before its release", () => {
    expect(isNewerVersion("0.4.0-rc.1", "0.4.0")).toBe(true);
    expect(isNewerVersion("0.4.0", "0.4.0-rc.1")).toBe(false);
    expect(isNewerVersion("0.4.0-rc.2", "0.4.0-rc.10")).toBe(true);
  });

  test("never calls something that isn't a version newer", () => {
    expect(isNewerVersion("0.3.0", "nightly")).toBe(false);
    expect(isNewerVersion("dev", "0.4.0")).toBe(false);
  });
});

describe("updateSteps", () => {
  const base = { version: "0.4.0", platform: "linux" };

  test("a service reinstalls into the running binary's folder, then restarts", () => {
    const steps = updateSteps({ ...base, kind: "service", binary: "/home/me/.local/bin/runyard" });
    expect(steps.command).toBe(
      "curl -fsSL https://frankievalentine.github.io/runyard/install.sh | RUNYARD_INSTALL_DIR='/home/me/.local/bin' sh && '/home/me/.local/bin/runyard' service install",
    );
  });

  test("quotes a folder with a quote in it", () => {
    const steps = updateSteps({ ...base, kind: "terminal", binary: "/opt/it's/runyard" });
    expect(steps.command).toContain(`RUNYARD_INSTALL_DIR='/opt/it'\\''s' sh`);
  });

  test("a Windows service stops before the binary is replaced", () => {
    const steps = updateSteps({
      ...base,
      platform: "win32",
      kind: "service",
      binary: "C:\\Users\\me\\AppData\\Local\\Programs\\Runyard\\runyard.exe",
    });
    expect(steps.command).toMatch(
      /^Stop-ScheduledTask -TaskName Runyard; \$env:RUNYARD_INSTALL_DIR=/,
    );
    expect(steps.command).toContain("install.ps1 | iex; & '");
  });

  test("Docker pulls the image and mentions a pinned version", () => {
    const steps = updateSteps({ ...base, kind: "docker", binary: "/usr/local/bin/runyard" });
    expect(steps.command).toContain("compose.yaml pull");
    expect(steps.note).toContain("set it to 0.4.0");
  });

  test("a checkout has no command", () => {
    expect(updateSteps({ ...base, kind: "source", binary: "/usr/bin/bun" }).command).toBeNull();
  });
});

describe("release files", () => {
  test("are named as the installers name them", () => {
    expect(releaseAsset("0.4.0", "darwin", "arm64")).toBe("runyard-0.4.0-darwin-arm64");
    expect(releaseAsset("0.4.0", "linux", "x64")).toBe("runyard-0.4.0-linux-x64");
    expect(releaseAsset("0.4.0", "linux", "arm64")).toBe("runyard-0.4.0-linux-arm64");
    expect(releaseAsset("0.4.0", "win32", "x64")).toBe("runyard-0.4.0-windows-x64.exe");
  });

  test("don't exist for a platform without a build, or for anything but a plain version", () => {
    expect(releaseAsset("0.4.0", "darwin", "x64")).toBeNull();
    expect(releaseAsset("0.4.0", "freebsd", "x64")).toBeNull();
    expect(releaseAsset("0.4.0/../../evil", "linux", "x64")).toBeNull();
    expect(releaseAsset("0.4.0-rc.1", "linux", "x64")).toBeNull();
  });

  test("find their checksum in SHA256SUMS by exact name", () => {
    const a = "a".repeat(64);
    const b = "B".repeat(64);
    const sums = `${a}  runyard-0.4.0-linux-x64\n${b}  runyard-0.4.0-linux-arm64\nshort  x\n`;
    expect(checksumFor(sums, "runyard-0.4.0-linux-x64")).toBe(a);
    expect(checksumFor(sums, "runyard-0.4.0-linux-arm64")).toBe(b.toLowerCase());
    expect(checksumFor(sums, "runyard-0.4.0-linux")).toBeNull();
    expect(checksumFor(sums, "x")).toBeNull();
  });
});
