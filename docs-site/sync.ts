// The docs are written where GitHub renders them: docs/guide/, CONTRIBUTING.md and CHANGELOG.md.
// This writes a copy of each into Starlight's content folder, with the frontmatter and site links it needs.
// Both outputs (src/content/docs/ apart from index.mdx, and public/) are ignored by git.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { openapi } from "../server/src/api/openapi.ts";

export const base = "/kestrel/";
export const repoUrl = "https://github.com/hyprsh/kestrel";

const here = import.meta.dirname;
const repo = resolve(here, "..");

/** The repo files and folders the site is made from, for the dev server to watch. */
export const sources = ["docs/guide", "CONTRIBUTING.md", "CHANGELOG.md"].map(
  (p) => join(repo, p),
);

/** The page a repo file becomes, as a path under the content folder, or undefined if it is not on the site. */
export function pageOf(source: string): string | undefined {
  const fixed: Record<string, string> = {
    "CONTRIBUTING.md": "development/contributing.md",
    "CHANGELOG.md": "changelog.md",
  };
  return fixed[source] ?? /^docs\/(guide\/[^/]+\.md)$/.exec(source)?.[1];
}

const urlOf = (page: string) => `${base}${page.replace(/\.md$/, "")}/`;

/** Where a link written in the repo file `source` points on the site. */
export function siteHref(
  source: string,
  href: string,
  exists: (path: string) => boolean,
): string {
  if (/^([a-z][a-z0-9+.-]*:|#)/i.test(href)) return href;
  // Already a site path, such as /api/reference/.
  if (href.startsWith("/")) return base + href.slice(1);
  const [path, hash] = href.split("#");
  const anchor = hash ? `#${hash}` : "";
  const target = posix.normalize(posix.join(posix.dirname(source), path));
  const page = pageOf(target);
  if (page) return urlOf(page) + anchor;
  if (target.startsWith("docs/guide/images/"))
    return `${base}images/${target.slice("docs/guide/images/".length)}`;
  if (target.startsWith("..") || !exists(target))
    throw new Error(`${source}: ${href} points at nothing`);
  return `${repoUrl}/${path.endsWith("/") ? "tree" : "blob"}/main/${target.replace(/\/$/, "")}${anchor}`;
}

/** A repo Markdown file as a Starlight page: its H1 becomes the title and its links become site links. */
export function toPage(
  source: string,
  markdown: string,
  exists: (path: string) => boolean,
): string {
  const heading = /^# (.+)$/m.exec(markdown);
  if (!heading)
    throw new Error(`${source}: no "# " heading to use as the page title`);
  const title = heading[1];
  // The changelog writes `<name>` as plain text, which HTML would swallow.
  const plain = source === "CHANGELOG.md";
  const link = (href: string) => siteHref(source, href, exists);

  let fence = "";
  const body = markdown
    .replace(heading[0], "")
    .split("\n")
    .map((line) => {
      const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (mark?.startsWith(fence)) fence = "";
        return line;
      }
      if (mark) {
        fence = mark;
        return line;
      }
      // Odd parts are inline code, which stays as written. A link's text may hold code, so
      // links are matched by their `](target)` end alone.
      return line
        .split(/(`[^`]*`)/)
        .map((part, i) => {
          if (i % 2) return part;
          const linked = part
            .replace(/\]\(([^)\s]+)\)/g, (_, href) => `](${link(href)})`)
            .replace(
              /\b(src|srcset|href)="([^"]+)"/g,
              (_, attr, href) => `${attr}="${link(href)}"`,
            );
          return plain ? linked.replace(/<(?=[a-z/])/gi, "&lt;") : linked;
        })
        .join("");
    })
    .join("\n");

  return `---\ntitle: ${JSON.stringify(title)}\neditUrl: ${repoUrl}/edit/main/${source}\n---\n${body}`;
}

const contract = join(repo, "server/src/api/contract");

/** The API's spec, as a running server builds it: from every route the contract declares. */
export async function spec(): Promise<object> {
  const routes = new Map<string, Parameters<typeof openapi>[0][number]>();
  const collect = (value: unknown) => {
    if (typeof value !== "object" || value === null) return;
    if ("operationId" in value)
      routes.set(
        value.operationId as string,
        value as Parameters<typeof openapi>[0][number],
      );
    // A settings section exports its two routes together.
    else if ("get" in value && "patch" in value)
      Object.values(value).forEach(collect);
  };
  for (const file of readdirSync(contract).sort())
    Object.values(await import(join(contract, file))).forEach(collect);
  return openapi([...routes.values()], { version: "2", baseUrl: "" });
}

const apiReference = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>API reference | Kestrel</title>
    <link rel="icon" href="${base}favicon.svg" />
  </head>
  <body>
    <p style="margin: 0; padding: 8px 16px; font: 14px system-ui, sans-serif">
      <a href="${base}">Kestrel documentation</a> · <a href="${base}guide/api/">Authentication</a>
    </p>
    <script id="api-reference" data-url="${base}api/openapi.json"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.76.4"></script>
  </body>
</html>
`;

// Writes only what changed, so the dev server reloads only what changed.
function write(path: string, content: string) {
  if (existsSync(path) && readFileSync(path, "utf8") === content) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function copy(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

export async function sync() {
  const exists = (path: string) => existsSync(join(repo, path));
  const guides = readdirSync(join(repo, "docs/guide")).filter((f) =>
    f.endsWith(".md"),
  );
  for (const source of [
    ...guides.map((f) => `docs/guide/${f}`),
    "CONTRIBUTING.md",
    "CHANGELOG.md",
  ]) {
    write(
      join(here, "src/content/docs", pageOf(source)!),
      toPage(source, readFileSync(join(repo, source), "utf8"), exists),
    );
  }
  const images = join(repo, "docs/guide/images");
  for (const f of readdirSync(images)) {
    if (statSync(join(images, f)).isFile())
      copy(join(images, f), join(here, "public/images", f));
  }
  copy(join(repo, "web/public/favicon.svg"), join(here, "public/favicon.svg"));
  write(join(here, "public/api/openapi.json"), JSON.stringify(await spec()));
  write(join(here, "public/api/reference/index.html"), apiReference);
}
