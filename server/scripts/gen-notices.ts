// Writes THIRD_PARTY_NOTICES.md, which About shows: the ported Radarr/Sonarr code, the bundled TRaSH data and logos, the
// Bun runtime inside the executables, and the licence texts of what the web app and the Silo plugin ship. Run after their
// dependencies or the TRaSH snapshot change: bun scripts/gen-notices.ts
import { readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { trashDir } from "./gen-trash.ts";

const root = join(import.meta.dir, "../..");
export const out = join(import.meta.dir, "../THIRD_PARTY_NOTICES.md");

/** The upstream releases the parser was ported from. A re-port changes these. */
const radarr = {
  version: "v5.28.0.10274",
  commit: "54cbbe05d976ac053744012f8b48d44e384e2d41",
};
const sonarr = {
  version: "v4.0.20.3014",
  commit: "cab419ade8ac7fcab5bf80394ee492abd35d5f5a",
};

const logos = [
  {
    name: "TMDB logo",
    owner: "TMDB",
    file: "web/src/assets/tmdb-blue-short.svg",
    source: "https://www.themoviedb.org/about/logos-attribution",
    terms: "https://www.themoviedb.org/api-terms-of-use",
  },
];

type Manifest = {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

const manifest = (dir: string): Promise<Manifest> =>
  Bun.file(join(dir, "package.json")).json();

/** Where `name` is installed, as seen from the package in `from`: its real path, beside which its own dependencies are. */
async function locate(name: string, from: string): Promise<string> {
  for (let at = from; at.startsWith(root); at = dirname(at)) {
    const dir = join(at, "node_modules", name);
    if (await Bun.file(join(dir, "package.json")).exists())
      return realpathSync(dir);
  }
  throw new Error(`${name} is not installed: run bun install`);
}

/** Every package an install without the dev dependencies brings, by name. */
async function shipped(app: string): Promise<[string, string][]> {
  const found = new Map<string, string>();
  const seen = new Set<string>();
  const walk = async (from: string) => {
    const {
      dependencies = {},
      peerDependencies = {},
      peerDependenciesMeta = {},
    } = await manifest(from);
    const peers = Object.keys(peerDependencies).filter(
      (name) => !peerDependenciesMeta[name]?.optional,
    );
    for (const name of [...Object.keys(dependencies), ...peers]) {
      const dir = await locate(name, from);
      if (seen.has(dir)) continue;
      seen.add(dir);
      found.set(name, dir);
      await walk(dir);
    }
  };
  await walk(app);
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
}

const indent = (text: string) =>
  text
    .trim()
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => `    ${line}`.trimEnd())
    .join("\n");

async function licences(dir: string): Promise<string> {
  const files = readdirSync(dir)
    .filter((name) => /^(licen[cs]e|copying|notice)/i.test(basename(name)))
    .sort();
  if (!files.length)
    return "(no licence file shipped; see the package's registry entry)";
  return (
    await Promise.all(files.map((name) => Bun.file(join(dir, name)).text()))
  )
    .map((text) => text.trim())
    .join("\n\n");
}

export async function generate(): Promise<string> {
  const { packageManager } = await Bun.file(
    join(import.meta.dir, "../package.json"),
  ).json();
  const web = join(root, "web");
  // These two are dev dependencies whose CSS is built into the web app, so they are credited without what they build with.
  const css = await Promise.all(
    ["shadcn", "tailwindcss"].map(async (name): Promise<[string, string]> => [
      name,
      await locate(name, web),
    ]),
  );
  const packages = [...(await shipped(web)), ...css].sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  const plugin = await shipped(join(root, "silo-plugin"));
  const sections = (found: [string, string][]) =>
    Promise.all(
      found.map(
        async ([name, dir]) => `### ${name}\n\n${indent(await licences(dir))}`,
      ),
    );
  // Bun's own page of what it links, without its front matter.
  const bunTypes = await locate(
    "bun-types",
    await locate("@types/bun", join(import.meta.dir, "..")),
  );
  const bunPage = (
    await Bun.file(join(bunTypes, "docs/project/license.mdx")).text()
  ).replace(/^---\n[\s\S]*?\n---\n/, "");
  for (const logo of logos)
    if (!(await Bun.file(join(root, logo.file)).exists()))
      throw new Error(`${logo.file} is gone: take its entry out`);
  return (
    [
      "# Third-party notices",
      "Kestrel is licensed under the GNU General Public License v3.0 only (GPL-3.0-only). It includes the following.",
      "## Radarr and Sonarr (ported code)",
      `Release-name parsing is a port of Radarr ${radarr.version} (commit \`${radarr.commit}\`, https://github.com/Radarr/Radarr) and of Sonarr ${sonarr.version} (commit \`${sonarr.commit}\`, https://github.com/Sonarr/Sonarr). Both are licensed under GPL-3.0; the ported code and its test fixtures keep that licence.`,
      "## TRaSH Guides (bundled data)",
      `Custom Formats and quality profiles come from https://github.com/TRaSH-Guides/Guides, bundled at commit \`${(await Bun.file(join(trashDir, "COMMIT")).text()).trim()}\` and updated from there. Licence (MIT):`,
      indent(await Bun.file(join(trashDir, "LICENSE")).text()),
      "## Trademark assets (bundled logos)",
      "These logos are trademarks of their owners, used under the owners' terms. Their use does not imply endorsement or certification by the owner.",
      logos
        .map(
          (l) =>
            `- ${l.name} (\`${l.file}\`), a trademark of ${l.owner}. Source: ${l.source}. Used per ${l.terms}. Not endorsed or certified by ${l.owner}.`,
        )
        .join("\n"),
      "## Bun (the runtime inside the executable)",
      `${packageManager.replace("bun@", "Bun ")}, https://github.com/oven-sh/bun. Its licence page:`,
      indent(bunPage),
      "## npm packages (the web app)",
      ...(await sections(packages)),
      "## npm packages (the Silo plugin)",
      "Its protocol files under `silo-plugin/proto/silo` are copied from Silo's plugin SDK, https://github.com/Silo-Server/silo-plugin-sdk (Apache-2.0):",
      indent(
        await Bun.file(join(root, "silo-plugin/proto/silo/LICENSE")).text(),
      ),
      ...(await sections(plugin)),
    ].join("\n\n") + "\n"
  );
}

if (import.meta.main) await Bun.write(out, await generate());
