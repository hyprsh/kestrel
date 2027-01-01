/** Newznab. It answers in XML (RSS 2.0 plus newznab attributes). Spec: https://newznab.readthedocs.io/en/latest/misc/api/ */
import { redact, retryAfterMs, send } from "../http.ts";
import type {
  Caps,
  Indexer,
  Release,
  SearchCaps,
  SearchQuery,
  SearchResult,
} from "../indexer.ts";
import { type Connection, httpUrl, PluginError, textOf } from "../plugin.ts";
import {
  attribute,
  child,
  children,
  type Node,
  parseXml,
  rootName,
  textIn,
} from "./xml.ts";

// Music is MP3 and lossless: the whole of 3000 has audiobooks and concert videos too.
const defaultCategories = { movie: "2000", tv: "5000", music: "3010,3040" };

/** The instance's URL with /api on the end exactly once. */
function apiUrl(conn: Connection): string {
  const raw = textOf(conn, "url").trim().replace(/\/+$/, "");
  const url = httpUrl(raw);
  if (!url) throw new PluginError("invalid", "URL must be an http(s) address");
  return url.pathname.replace(/\/+$/, "").endsWith("/api") ? raw : `${raw}/api`;
}

const get = (conn: Connection, url: string, signal?: AbortSignal) =>
  send({ url, signal, name: "the indexer", maxBytes: 64 << 20 });

/** What an HTTP status says, or null for a 200. */
function statusError(status: number): PluginError | null {
  if (status === 200) return null;
  if (status === 401 || status === 403)
    return new PluginError("auth", "the indexer rejected the API key");
  return new PluginError("unavailable", `the indexer answered HTTP ${status}`);
}

// An <error code description/> answer. Codes 100-199 are account problems, 500 is the request budget, 501 the download
// budget.
function bodyError(
  conn: Connection,
  text: string,
  headers: Headers,
  limit?: "grab",
): PluginError {
  const node = parseXml(text) ?? undefined;
  const code = whole(attribute(node, "code"));
  const message = redact(
    attribute(node, "description").trim() || `error ${code}`,
    textOf(conn, "api_key"),
  );
  const limited = (kind: "search" | "grab") =>
    new PluginError("rate_limited", message, {
      retryAfterMs: retryAfterMs(headers),
      limit: limit ?? kind,
    });
  if (code >= 100 && code < 200)
    return new PluginError(
      "auth",
      `the indexer rejected the API key: ${message}`,
    );
  if (code === 500) return limited("search");
  if (code === 501) return limited("grab");
  if (code >= 200 && code < 300)
    return new PluginError(
      "invalid",
      `the indexer refused the request: ${message}`,
    );
  if (code === 300) return new PluginError("not_found", message);
  return new PluginError(
    "unavailable",
    `the indexer reported an error: ${message}`,
  );
}

/** Calls /api with `params` and returns the body of a non-error answer. */
async function api(
  conn: Connection,
  params: URLSearchParams,
  signal?: AbortSignal,
): Promise<string> {
  params.set("apikey", textOf(conn, "api_key"));
  const answer = await get(conn, `${apiUrl(conn)}?${params}`, signal);
  const text = answer.text();
  const root = rootName(text);
  if (answer.status === 429 && root !== "error")
    throw new PluginError(
      "rate_limited",
      "the indexer is rate limiting Kestrel",
      { retryAfterMs: retryAfterMs(answer.headers) },
    );
  if (root === "error") throw bodyError(conn, text, answer.headers);
  const failed = statusError(answer.status);
  if (failed) throw failed;
  return text;
}

/** A whole number, or 0. */
const whole = (text: string): number =>
  /^[+-]?\d+$/.test(text) && Number.isSafeInteger(Number(text))
    ? Number(text)
    : 0;

const list = (text: string): string[] =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

async function readCaps(
  conn: Connection,
  signal?: AbortSignal,
): Promise<{ caps: Caps; title: string }> {
  const text = await api(conn, new URLSearchParams({ t: "caps" }), signal);
  const doc = rootName(text) === "caps" ? parseXml(text) : null;
  if (doc === null)
    throw new PluginError(
      "unavailable",
      "the indexer answered something that is not Newznab caps (is the URL right?)",
    );
  const searching = child(doc, "searching");
  const search = (name: string): SearchCaps => {
    const node = child(searching, name);
    return {
      available: attribute(node, "available").toLowerCase() === "yes",
      params: list(attribute(node, "supportedParams")),
    };
  };
  const limits = child(doc, "limits");
  const pageSize = whole(attribute(limits, "default"));
  const categories = children(child(doc, "categories"), "category").flatMap(
    (category) => {
      const name = attribute(category, "name");
      return [
        { id: whole(attribute(category, "id")), name },
        ...children(category, "subcat").map((sub) => ({
          id: whole(attribute(sub, "id")),
          name: `${name}/${attribute(sub, "name")}`,
        })),
      ];
    },
  );
  return {
    title: attribute(child(doc, "server"), "title"),
    caps: {
      pageSize,
      maxPageSize: Math.max(whole(attribute(limits, "max")), pageSize),
      text: search("search"),
      movie: search("movie-search"),
      tv: search("tv-search"),
      categories,
    },
  };
}

function categoriesOf(
  conn: Connection,
  query: SearchQuery,
): (number | string)[] {
  if (query.categories?.length) return query.categories;
  const configured =
    query.media === "music"
      ? ""
      : textOf(
          conn,
          query.media === "movie" ? "movie_categories" : "tv_categories",
        ).trim();
  const parts = list(configured || defaultCategories[query.media]);
  const bad = parts.find((part) => whole(part) <= 0);
  if (bad !== undefined)
    throw new PluginError(
      "invalid",
      `category ${JSON.stringify(bad)} is not a number`,
    );
  if (!parts.length) throw new PluginError("invalid", "no categories");
  return parts.map(whole);
}

function searchParams(conn: Connection, query: SearchQuery): URLSearchParams {
  const params = new URLSearchParams({
    cat: categoriesOf(conn, query).join(","),
    extended: "1",
    offset: String(Math.max(query.offset ?? 0, 0)),
  });
  if (query.limit && query.limit > 0) params.set("limit", String(query.limit));
  const kind = query.media === "movie" ? "movie" : "tvsearch";
  if (query.mode === "text") {
    if (!query.text?.trim())
      throw new PluginError("invalid", "a text search needs text");
    params.set("t", "search");
    params.set("q", query.text);
    return params;
  }
  params.set("t", kind);
  if (query.mode === "rss") return params;
  if (query.text) params.set("q", query.text);
  if (query.imdbId) params.set("imdbid", query.imdbId.replace(/^tt/, ""));
  if (query.tmdbId) params.set("tmdbid", String(query.tmdbId));
  if (query.tvdbId) params.set("tvdbid", String(query.tvdbId));
  if (query.season) {
    params.set("season", query.season === "0" ? "00" : query.season);
    if (query.episode) params.set("ep", query.episode);
  }
  return params;
}

/** "tt" and at least seven digits for an IMDb id given with or without "tt". */
function imdb(text: string): string {
  const digits = text.trim().replace(/^tt/, "");
  return /[^0]/.test(digits) ? `tt${digits.padStart(7, "0")}` : "";
}

/** Strips an "S" or "E" and leading zeros: "S01" is "1", "00" is "0". A daily "03/15" is kept as it is. */
function numbered(text: string): string {
  const rest = text.trim().replace(/^[SsEe]+/, "");
  if (!/^\d+$/.test(rest)) return rest;
  return rest.replace(/^0+(?=\d)/, "");
}

function release(item: Node): Release {
  const attrs = new Map<string, string[]>();
  for (const attr of children(item, "attr")) {
    const name = attribute(attr, "name");
    const values = attrs.get(name) ?? [];
    values.push(attribute(attr, "value").trim());
    attrs.set(name, values);
  }
  const first = (name: string) => attrs.get(name)?.[0] ?? "";
  const enclosure = child(item, "enclosure");
  const guid = textIn(child(item, "guid")) || first("guid");
  const info = textIn(child(item, "comments")).split("#")[0]!;
  const date = (text: string) => Date.parse(text) || 0;
  return {
    guid,
    title: textIn(child(item, "title")),
    downloadUrl:
      attribute(enclosure, "url").trim() || textIn(child(item, "link")),
    infoUrl: info || (guid.startsWith("http") ? guid : ""),
    publishDate:
      date(first("usenetdate")) || date(textIn(child(item, "pubDate"))),
    size: whole(first("size")) || whole(attribute(enclosure, "length").trim()),
    categories: (attrs.get("category") ?? []).map(whole).filter((n) => n !== 0),
    imdbId: imdb(first("imdb")),
    tmdbId: whole(first("tmdbid")),
    tvdbId: whole(first("tvdbid")),
    season: numbered(first("season")),
    episode: numbered(first("episode")),
    languages: (attrs.get("language") ?? []).flatMap(list),
    grabs: whole(first("grabs")),
    scene: first("prematch") === "1" || first("haspretime") === "1",
    nuked: first("nuked") === "1",
    password: whole(first("password")),
    files: whole(first("files")),
    group: first("group"),
  };
}

function parseFeed(text: string): SearchResult {
  const doc = rootName(text) === "rss" ? parseXml(text) : null;
  if (doc === null)
    throw new PluginError(
      "unavailable",
      "the indexer answered something that is not a Newznab feed (is the URL right?)",
    );
  const channel = child(doc, "channel");
  const response = child(channel, "response");
  const reported = child(channel, "apilimits");
  // Indexers disagree on the attributes' case (apicurrent or apiCurrent).
  const quota = new Map(
    typeof reported === "object"
      ? Object.entries(reported).map(([key, value]) => [
          key.toLowerCase(),
          String(value),
        ])
      : [],
  );
  const of = (name: string) => whole(quota.get(`@${name}`) ?? "");
  return {
    releases: children(channel, "item").map(release),
    offset: whole(attribute(response, "offset")),
    total: whole(attribute(response, "total")),
    limits:
      reported === undefined
        ? null
        : {
            apiCurrent: of("apicurrent"),
            apiMax: of("apimax"),
            grabCurrent: of("grabcurrent"),
            grabMax: of("grabmax"),
          },
  };
}

export const newznab: Indexer = {
  manifest: {
    id: "newznab",
    name: "Newznab",
    contract: "indexer.v1",
    version: "1",
    capabilities: { protocols: ["usenet"] },
    fields: [
      {
        key: "url",
        label: "URL",
        type: "url",
        required: true,
        help: "The indexer's address, e.g. https://indexer.example. Kestrel adds /api.",
      },
      {
        key: "api_key",
        label: "API key",
        type: "secret",
        required: true,
        help: "Your API key on the indexer.",
      },
      {
        key: "movie_categories",
        label: "Movie categories",
        type: "text",
        default: defaultCategories.movie,
        help: "Comma-separated category IDs searched for Movies. 2000 covers every Movies sub-category.",
      },
      {
        key: "tv_categories",
        label: "Series categories",
        type: "text",
        default: defaultCategories.tv,
        help: "Comma-separated category IDs searched for Series. 5000 covers every TV sub-category.",
      },
      {
        key: "search_gap_seconds",
        label: "Seconds between searches",
        type: "int",
        default: 2,
        help: "The least Kestrel waits between two search requests to this indexer. A search you start by hand waits half as long, and sweeps at least 10 seconds. Slow answers widen it for a while. 0 for none.",
      },
      {
        key: "api_requests_per_day",
        label: "API requests per day",
        type: "int",
        help: "Leave empty for no limit. Kestrel stays under it by pausing searches.",
      },
      {
        key: "grabs_per_day",
        label: "Grabs per day",
        type: "int",
        help: "Leave empty for no limit. Kestrel stops grabbing from this indexer for the rest of the UTC day once it is reached.",
      },
    ],
  },

  async test(conn, signal) {
    const { caps, title } = await readCaps(conn, signal);
    // Many indexers serve caps to anyone, so only a search proves the key.
    await newznab.search(
      conn,
      { media: "movie", mode: "rss", limit: 1 },
      signal,
    );
    return {
      message: `${title || "Newznab indexer"} (${caps.categories.length} categories)`,
    };
  },

  caps: async (conn, signal) => (await readCaps(conn, signal)).caps,

  async search(conn, query, signal) {
    const found = parseFeed(await api(conn, searchParams(conn, query), signal));
    // Some indexers link a Release's page with the key in it, which must not come out of Kestrel's API.
    const key = textOf(conn, "api_key");
    return {
      ...found,
      releases: found.releases.map((r) => ({
        ...r,
        infoUrl: redact(r.infoUrl, key),
      })),
    };
  },

  // The release's own link already carries the credentials the indexer wants.
  async fetch(conn, downloadUrl, signal) {
    if (!httpUrl(downloadUrl))
      throw new PluginError(
        "invalid",
        "the download URL must be an http(s) address",
      );
    const answer = await get(conn, downloadUrl, signal);
    if (answer.status === 404 || answer.status === 410)
      throw new PluginError(
        "not_found",
        "the indexer no longer has this release",
      );
    if (answer.status === 429)
      throw new PluginError(
        "rate_limited",
        "the indexer's download limit is reached",
        { retryAfterMs: retryAfterMs(answer.headers), limit: "grab" },
      );
    const failed = statusError(answer.status);
    if (failed) throw failed;
    const text = answer.text();
    const root = rootName(text);
    if (root === "nzb") return answer.body;
    if (root === "error") throw bodyError(conn, text, answer.headers, "grab");
    throw new PluginError(
      "unavailable",
      "the indexer answered something that is not an NZB",
    );
  },
};
