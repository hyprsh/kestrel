import { describe, expect, test } from "bun:test";
import { createIssues } from "../../src/health/health.ts";
import { createHistory } from "../../src/history/history.ts";
import { withTrigger } from "../../src/history/trigger.ts";
import { createDocuments } from "../../src/settings/documents.ts";
import {
  covers,
  createReleaseCheck,
  newer,
} from "../../src/updates/releases.ts";
import { serve, testStore } from "../fakes.ts";

const hour = 3_600_000;
const pass = {
  signal: new AbortController().signal,
  progress: () => {},
  outcome: () => {},
};

function rig(version = "0.2.0") {
  const store = testStore();
  const history = createHistory(store);
  const issues = createIssues(store, history);
  const clock = { now: Date.UTC(2026, 2, 1) };
  const github = {
    release: "0.3.0" as string | null,
    status: 200,
    asked: 0,
    range: ">= 0.1.0, < 0.3.0",
  };
  const api = serve((_request, url) => {
    github.asked++;
    if (github.status !== 200)
      return new Response("", { status: github.status });
    if (url.pathname.endsWith("/releases/latest"))
      return github.release
        ? Response.json({
            tag_name: `v${github.release}`,
            html_url: "https://example/r",
          })
        : new Response("", { status: 404 });
    return Response.json([
      {
        ghsa_id: "GHSA-1",
        state: "published",
        vulnerabilities: [
          { vulnerable_version_range: github.range, patched_versions: "0.3.0" },
        ],
      },
    ]);
  });
  const upgraded = (to: string) =>
    createReleaseCheck({
      store,
      documents: createDocuments(store),
      history,
      issues,
      version: to,
      api,
      now: () => clock.now,
    });
  const check = upgraded(version);
  return {
    check,
    upgraded,
    issues,
    clock,
    github,
    run: () => check.loop.run(pass),
  };
}

describe("the update check", () => {
  test("compares versions, and edge builds never see an update", () => {
    expect([
      newer("0.3.0", "0.2.9"),
      newer("v0.3.0", "0.3.0"),
      newer("0.3.0", "edge"),
    ]).toEqual([true, false, false]);
    expect([
      covers(">= 0.1.0, < 0.3.0", "0.2.0"),
      covers("< 0.2.0", "0.2.0"),
      covers("= 0.2.0", "v0.2.0"),
      covers("garbage", "0.2.0"),
      covers("", "0.2.0"),
    ]).toEqual([true, false, true, false, false]);
  });

  test("offers the newer release and warns of a security fix, asking once a day", async () => {
    const { check, issues, clock, github, run } = rig();
    await run();
    expect(check.update()).toEqual({
      version: "0.3.0",
      url: "https://example/r",
    });
    expect(check.checkedAt()).toBe(clock.now);
    expect(issues.list().map((r) => r.message)).toEqual([
      "Kestrel 0.2.0 has a security fix: GHSA-1, update to >= 0.3.0",
    ]);
    clock.now += hour;
    await run();
    expect(github.asked).toBe(2);
    clock.now += 24 * hour;
    github.range = "< 0.1.0";
    await run();
    expect(issues.list()).toEqual([]);
  });

  test("a failed check is tried again at the next look, and no release is not an error", async () => {
    const { check, github, run } = rig();
    github.status = 403;
    await expect(Promise.resolve(run())).rejects.toThrow("rate limit");
    github.status = 200;
    github.release = null;
    await run();
    expect(check.update()).toBeNull();
    expect(check.checkedAt()).not.toBeNull();
  });

  test("an upgrade asks again at once, so a fixed warning goes", async () => {
    const before = rig("0.2.0");
    await before.run();
    const after = before.upgraded("0.3.0");
    await after.loop.run(pass);
    expect(before.issues.list()).toEqual([]);
  });

  test("switched off it asks nothing and takes back what it showed", async () => {
    const { check, issues, github, run } = rig();
    await run();
    expect(
      withTrigger({ kind: "person", actor: "admin", via: null }, () =>
        check.setEnabled(false),
      ),
    ).toBe(true);
    expect([issues.list(), check.update(), check.checkedAt()]).toEqual([
      [],
      null,
      null,
    ]);
    await run();
    expect(github.asked).toBe(2);
    expect(check.loop.disabledBy?.()).toBe("github_check");
  });
});
