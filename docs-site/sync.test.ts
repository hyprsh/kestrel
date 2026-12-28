import { expect, test } from "bun:test";
import { siteHref, spec, toPage } from "./sync.ts";

const exists = (path: string) => path === "server/src/api/contract/";

test("a link to another page goes to the page, with its anchor", () => {
  expect(siteHref("docs/guide/api.md", "concepts.md#version", exists)).toBe(
    "/kestrel/guide/concepts/#version",
  );
  expect(siteHref("docs/guide/concepts.md", "../../CHANGELOG.md", exists)).toBe(
    "/kestrel/changelog/",
  );
});

test("a link to a repo file goes to GitHub, and a link to nothing fails", () => {
  expect(
    siteHref("docs/guide/api.md", "../../server/src/api/contract/", exists),
  ).toBe("https://github.com/hyprsh/kestrel/tree/main/server/src/api/contract");
  expect(() => siteHref("docs/guide/api.md", "../gone.md", exists)).toThrow(
    "points at nothing",
  );
});

test("a page takes its title from the heading and leaves code alone", () => {
  const page = toPage(
    "docs/guide/api.md",
    "# The API\n\nSee [`Slot`](troubleshooting.md) and `[x](y.md)`.\n\n```text\n[x](y.md)\n```\n",
    exists,
  );
  expect(page).toContain('title: "The API"');
  expect(page).not.toContain("# The API");
  expect(page).toContain(
    "[`Slot`](/kestrel/guide/troubleshooting/) and `[x](y.md)`",
  );
  expect(page).toContain("```text\n[x](y.md)\n```");
});

test("plain text in angle brackets stays visible in the changelog", () => {
  expect(
    toPage("CHANGELOG.md", "# Changelog\n\nNamed <name>, `<id>`.\n", exists),
  ).toContain("Named &lt;name>, `<id>`.");
});

test("the API reference has the contract's routes, the settings sections among them", async () => {
  const { paths } = (await spec()) as { paths: Record<string, object> };
  expect(Object.keys(paths["/settings/display"]!)).toEqual(["get", "patch"]);
  expect(paths["/titles/{id}"]).toBeDefined();
});
