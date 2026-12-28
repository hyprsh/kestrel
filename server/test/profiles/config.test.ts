import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp } from "../support.ts";

const files: string[] = [];
const apps: ReturnType<typeof startApp>[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.stop();
  for (const file of files.splice(0)) rmSync(file, { force: true });
});

/** A server started with a Config File holding `yaml`, over its own config dir or an earlier one's. */
function boot(yaml: string, dir?: string) {
  const configFile = join(tmpdir(), `kestrel-${crypto.randomUUID()}.yaml`);
  writeFileSync(configFile, yaml);
  files.push(configFile);
  const started = startApp({ config: { configFile }, dir });
  apps.push(started);
  return started;
}

const everything = `
language_region: { primary_language: de, release_date_country: AT }
profiles:
  hd-primary: { enabled: true, original_language: accept }
  remux-4k: { enabled: true, original_language: reject, name: 4K Remux, release_family: remux-web, resolution: uhd, language_rule: primary }
version_defaults:
  movie: { hd: hd-primary, uhd: remux-4k }
  series: { hd: hd-primary }
`;

describe("the Config File", () => {
  test("declares the language, every Profile and the Version defaults, which the API then refuses to change", async () => {
    const { admin, app } = boot(everything);
    const call = await admin();
    expect((await call("GET", "/settings/language-region")).body).toEqual({
      primary_language: "de",
      release_date_country: "AT",
      from_config_file: true,
    });
    const { items, from_config_file } = (await call("GET", "/profiles")).body;
    expect(from_config_file).toBe(true);
    expect(
      items
        .filter((p: { enabled: boolean }) => p.enabled)
        .map((p: { key: string }) => p.key),
    ).toEqual(["hd-primary", "remux-4k"]);
    expect((await call("GET", "/settings/version-defaults")).body).toEqual({
      movie: { hd: "hd-primary", uhd: "remux-4k" },
      series: { hd: "hd-primary", uhd: null },
      from_config_file: true,
    });
    expect(
      (await call("PATCH", "/profiles/hd-primary", { enabled: false })).status,
    ).toBe(409);
    expect((await call("DELETE", "/profiles/remux-4k")).status).toBe(409);
    expect(
      (
        await call("PATCH", "/settings/version-defaults", {
          series: { hd: null },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("PATCH", "/settings/language-region", {
          primary_language: "en",
        })
      ).status,
    ).toBe(409);
    expect(app.history.list().map((e) => e.reason)).toContain(
      "declared in the Config File",
    );
  });

  test.each([
    [
      "profiles:\n  hd-primary: { enabled: true, original_language: accept, nmae: x }",
      "profiles.hd-primary.nmae",
    ],
    [
      "profiles:\n  hd-primary: { enabled: true, original_language: accept, name: x }",
      "cannot be set on a builtin Profile",
    ],
    [
      "profiles:\n  mine: { enabled: true, original_language: reject }",
      "needs name",
    ],
    [
      "version_defaults:\n  movie: { uhd: hd-primary }",
      "version_defaults.movie.uhd",
    ],
  ])("ends the start on what it cannot do: %s", (yaml, message) => {
    expect(() => boot(yaml)).toThrow(message);
  });
});

describe("a restart over the same data", () => {
  const mine = (extra: string) =>
    `mine: { enabled: true, original_language: reject, ${extra} }`;
  const web =
    "name: Mine, release_family: web, resolution: hd, language_rule: primary";
  const file = (profile: string, more = "") =>
    `profiles:\n  hd-primary: { enabled: true, original_language: offer }\n  ${profile}\n${more}`;

  /** Starts `before`, stops, and starts `after` over what it left. */
  async function restart(
    before: string,
    after: string,
    between: (app: ReturnType<typeof boot>) => void | Promise<void> = () => {},
  ) {
    const first = boot(before);
    await between(first);
    await first.app.stop();
    first.store.close();
    apps.splice(apps.indexOf(first), 1);
    return boot(after, first.dir);
  }
  const profile = (app: ReturnType<typeof boot>, key: string) =>
    app.store.db
      .query<Record<string, unknown>, [string]>(
        "SELECT * FROM profiles WHERE key = ?",
      )
      .get(key)!;
  const defaults = (app: ReturnType<typeof boot>) =>
    app.store.db
      .query(
        "SELECT kind, resolution, profile_key FROM version_defaults ORDER BY kind, resolution",
      )
      .all();

  test("writes nothing when the file is the same", async () => {
    const changes = (app: ReturnType<typeof boot>) =>
      app.app.history.list().length;
    let count = 0;
    const again = await restart(
      everything,
      everything,
      (app) => void (count = changes(app)),
    );
    expect(changes(again)).toBe(count);
  });

  test("takes a changed recipe", async () => {
    const after =
      "name: Mine, release_family: web, resolution: hd, language_rule: original";
    const app = await restart(
      file(
        mine(web).replace(
          "original_language: reject",
          "original_language: offer",
        ),
      ),
      file(mine(after)),
    );
    expect(profile(app, "mine")).toMatchObject({
      language_rule: "original",
      original_language: "reject",
    });
  });

  test("takes a new key under an old name, and two Profiles that swap names", async () => {
    const other = (key: string, name: string) =>
      `${key}: { enabled: true, original_language: reject, name: ${name}, release_family: web, resolution: hd, language_rule: en }`;
    const renamed = await restart(
      file(mine(web)),
      file(other("newer", "Mine")),
    );
    expect([
      profile(renamed, "newer").name,
      profile(renamed, "mine").name,
    ]).toEqual(["Mine", "Mine (mine)"]);
    const swapped = await restart(
      file(`${mine(web)}\n  ${other("b", "B")}`),
      file(`${mine(web.replace("Mine", "B"))}\n  ${other("b", "Mine")}`),
    );
    expect([profile(swapped, "mine").name, profile(swapped, "b").name]).toEqual(
      ["B", "Mine"],
    );
  });

  test("takes a Language, a resolution or a recipe that the defaults move with", async () => {
    const before = file(
      mine(web),
      "version_defaults:\n  movie: { hd: mine }\n  series: { hd: mine }",
    );
    const german = `language_region: { primary_language: de, release_date_country: DE }\n${file("", "version_defaults:\n  movie: { hd: hd-primary }")}`;
    expect(defaults(await restart(before, german))).toEqual([
      { kind: "movie", resolution: "hd", profile_key: "hd-primary" },
    ]);
    const uhd = file(
      mine(web.replace("resolution: hd", "resolution: uhd")),
      "version_defaults:\n  movie: { uhd: mine }",
    );
    expect(defaults(await restart(before, uhd))).toEqual([
      { kind: "movie", resolution: "uhd", profile_key: "mine" },
    ]);
  });

  test("refuses a default the new recipe does not apply to, and turns off one the file does not declare", async () => {
    const sqp = mine(web.replace("release_family: web", "release_family: sqp"));
    const declared = "version_defaults:\n  series: { hd: mine }";
    await expect(
      restart(file(mine(web), declared), file(sqp, declared)),
    ).rejects.toThrow("version_defaults.series.hd");
    const before = file(mine(web), declared);
    const app = await restart(before, file(sqp));
    expect(defaults(app)).toEqual([]);
  });

  test("starts, with the Profile disabled, when the Language took its TRaSH profile away", async () => {
    const yaml = file(mine(web));
    const app = await restart(yaml, yaml, async ({ admin }) => {
      const call = await admin();
      expect(
        (
          await call("PATCH", "/settings/language-region", {
            primary_language: "de",
          })
        ).status,
      ).toBe(200);
    });
    expect(profile(app, "mine").enabled).toBe(0);
  });
});
