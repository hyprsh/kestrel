import { describe, expect, test } from "bun:test";
import { createIssues } from "../../src/health/health.ts";
import { createHistory } from "../../src/history/history.ts";
import { testStore } from "../fakes.ts";

function rig() {
  const store = testStore();
  const clock = { now: Date.UTC(2026, 2, 1, 10) };
  const history = createHistory(store, () => clock.now);
  const issues = createIssues(store, history, () => clock.now);
  const logged = () =>
    history
      .list()
      .map((e) => e.kind)
      .reverse();
  return { issues, clock, logged, history };
}

const issue = {
  key: "exdev:1",
  kind: "exdev",
  severity: "warning" as const,
  message: "copied",
  dismissible: true,
};

describe("Needs attention rows", () => {
  test("raising again bumps the count and keeps the first sighting; the Log hears only of appearing and going", () => {
    const { issues, clock, logged } = rig();
    issues.raise(issue);
    const first = clock.now;
    clock.now += 60_000;
    issues.raise({ ...issue, message: "copied again" });
    expect(issues.list()).toMatchObject([
      { count: 2, firstAt: first, lastAt: clock.now, message: "copied again" },
    ]);
    issues.clear("exdev:1");
    issues.clear("exdev:1");
    expect(issues.list()).toEqual([]);
    expect(logged()).toEqual(["health_raised", "health_cleared"]);
  });

  test("Blocking rows come first, then the newest", () => {
    const { issues, clock } = rig();
    for (const [key, severity] of [
      ["a", "warning"],
      ["b", "blocking"],
      ["c", "warning"],
    ] as const) {
      clock.now += 1000;
      issues.raise({ key, kind: "k", severity, message: key });
    }
    expect(issues.list().map((r) => r.key)).toEqual(["b", "c", "a"]);
  });

  test("dismiss hides a one-off warning until it recurs, and only that kind of row", () => {
    const { issues } = rig();
    issues.raise(issue);
    issues.raise({
      key: "low_disk",
      kind: "low_disk_space",
      severity: "warning",
      message: "full",
    });
    const id = (key: string) => issues.list().find((r) => r.key === key)!.id;
    expect(issues.dismiss(id("low_disk"))).toBe("not_dismissible");
    expect(issues.dismiss(999)).toBe("not_found");
    expect(issues.dismiss(id("exdev:1"))).toBe("dismissed");
    expect(issues.list().map((r) => r.key)).toEqual(["low_disk"]);
    issues.raise(issue);
    expect(issues.list()).toHaveLength(2);
  });

  test("clearExcept retires the rows of a kind that no longer hold", () => {
    const { issues } = rig();
    for (const key of ["r:1", "r:2"])
      issues.raise({ key, kind: "r", severity: "warning", message: key });
    issues.clearExcept("r", ["r:2"]);
    expect(issues.list().map((r) => r.key)).toEqual(["r:2"]);
  });
});
