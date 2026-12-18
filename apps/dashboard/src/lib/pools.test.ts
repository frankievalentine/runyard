import type { YardView } from "@runyard/core";
import { expect, test } from "vite-plus/test";
import { scopeWhere, unpooledAccounts } from "./pools.ts";

const view = {
  github: {
    apps: [{ forgeId: "gh_1", installations: [{ account: "acme-demo" }, { account: "solo" }] }],
  },
  forgejo: {
    connections: [
      {
        forgeId: "fj_1",
        baseUrl: "https://forgejo.demo",
        scopes: [
          { kind: "user", target: "frankie-demo", repos: [] },
          { kind: "org", target: "yard-club", repos: [] },
        ],
      },
    ],
  },
  pools: {
    pools: [
      {
        scopes: [
          { forgeId: "fj_1", kind: "user", target: "frankie-demo" },
          { forgeId: "gh_1", kind: "repo", target: "Solo/app" },
        ],
      },
    ],
  },
} as unknown as YardView;

test("accounts no pool serves are listed with where they live", () => {
  expect(unpooledAccounts(view)).toEqual([
    { forgeId: "gh_1", account: "acme-demo", where: "GitHub" },
    { forgeId: "fj_1", account: "yard-club", where: "forgejo.demo" },
  ]);
});

test("a pool serving one repository counts for its account", () => {
  expect(unpooledAccounts(view).map((a) => a.account)).not.toContain("solo");
});

test("a scope is placed on GitHub or its Forgejo host", () => {
  expect(scopeWhere(view, { forgeId: "fj_1", kind: "org", target: "x" })).toBe("forgejo.demo");
  expect(scopeWhere(view, { forgeId: "gh_1", kind: "org", target: "x" })).toBe("GitHub");
});
