// The web app's built files. A file is served as it is, and index.html answers every other path without an extension,
// which the app routes itself.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";

/** Where the build is: in the executable, where `--asset` puts it, or beside the source. */
export function webDir(): string {
  const embedded = join(import.meta.dir, "dist");
  return existsSync(embedded)
    ? embedded
    : [import.meta.dir, "..", "..", "web", "dist"].reduce((path, part) =>
        join(path, part),
      );
}

// Fonts and images are compressed already.
const compressible = new Set([".js", ".css", ".svg", ".json", ".map"]);

export const acceptsGzip = (request: Request) =>
  (request.headers.get("Accept-Encoding") ?? "").split(",").some((part) => {
    const [coding, params] = part.split(";");
    return (
      coding!.trim().toLowerCase() === "gzip" &&
      !/^q=0(\.0*)?$/i.test(params?.trim() ?? "")
    );
  });

/** Answers what the API does not. `dir` is read once, so only the files that were in it are served. */
export function webApp(
  dir: string,
  baseUrl: string,
): (request: Request) => Response {
  const files = new Map<string, string>();
  if (existsSync(join(dir, "index.html"))) {
    for (const entry of readdirSync(dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      files.set(relative(dir, path), path);
    }
  }
  // Its URLs are relative, so this is what makes the app work under a prefix.
  const page = files.get("index.html");
  const index =
    page &&
    readFileSync(page, "utf8").replace(
      '<base href="/" />',
      `<base href="${baseUrl}/" />`,
    );
  const gzipped = new Map<string, Uint8Array<ArrayBuffer>>();

  return (request) => {
    const { pathname } = new URL(request.url);
    if (
      (request.method !== "GET" && request.method !== "HEAD") ||
      (pathname !== baseUrl && !pathname.startsWith(`${baseUrl}/`))
    ) {
      return new Response("Not found", { status: 404 });
    }
    if (index === undefined)
      return new Response("the web app is not built into this server", {
        status: 503,
      });
    const name = pathname.slice(baseUrl.length + 1);
    const path = name === "index.html" ? undefined : files.get(name);
    if (!path) {
      // A missing file, not a path of the app's.
      if (name !== "index.html" && extname(name))
        return new Response("Not found", { status: 404 });
      return new Response(index, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        },
      });
    }
    const file = Bun.file(path);
    const headers = new Headers({
      "Content-Type":
        extname(name) === ".webmanifest"
          ? "application/manifest+json"
          : file.type,
    });
    // A file under assets/ carries a hash of itself in its name.
    if (!name.startsWith("assets/")) return new Response(file, { headers });
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    if (!compressible.has(extname(name)))
      return new Response(file, { headers });
    headers.set("Vary", "Accept-Encoding");
    if (!acceptsGzip(request)) return new Response(file, { headers });
    let bytes = gzipped.get(name);
    if (!bytes) gzipped.set(name, (bytes = Bun.gzipSync(readFileSync(path))));
    headers.set("Content-Encoding", "gzip");
    return new Response(bytes, { headers });
  };
}
