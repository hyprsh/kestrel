// The links to albums Kestrel takes. The web app asks it whether a text is one, and the server which one: only ids are
// kept and the addresses are built here, so nothing else of what was pasted goes anywhere.

export type AlbumLink =
  | { kind: "musicbrainz"; entity: "release-group" | "release"; mbid: string }
  /** `addresses` are how MusicBrainz may have it. `name` is what the link calls the album, or "". */
  | { kind: "service"; addresses: string[]; name: string }
  /** A list ("OLAK5uy_…") or a page ("MPREb_…"). */
  | { kind: "youtube"; id: string };

/** An Apple Music link names a country, and MusicBrainz mostly has the link of another one. */
const countries =
  "us gb de fr ca au jp ch at it es nl be se no dk fi ie nz br mx pl".split(
    " ",
  );

const onYoutube = /^OLAK5uy_[\w-]{20,60}$/;
export const youtubeAddresses = (list: string) =>
  ["music", "www"].map(
    (host) => `https://${host}.youtube.com/playlist?list=${list}`,
  );

/** What a service's address names, by its path without a language or country in front. */
const services: Record<
  string,
  (parts: string[], url: URL) => AlbumLink | undefined
> = {
  "musicbrainz.org": ([entity, mbid = ""]) =>
    (entity === "release-group" || entity === "release") &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(mbid)
      ? { kind: "musicbrainz", entity, mbid }
      : undefined,

  "open.spotify.com": (parts) => {
    const [kind, id = ""] = /^intl-/.test(parts[0] ?? "")
      ? parts.slice(1)
      : parts;
    return kind === "album" && /^[A-Za-z0-9]{22}$/.test(id)
      ? {
          kind: "service",
          addresses: [`https://open.spotify.com/album/${id}`],
          name: "",
        }
      : undefined;
  },

  "music.apple.com": (parts, url) => {
    const country = /^[a-z]{2}$/.test(parts[0] ?? "") ? parts[0]! : "us";
    const at = parts.indexOf("album");
    const id = parts.at(-1) ?? "";
    // With `i` it is one song of the album.
    if (at < 0 || at > 1 || !/^\d{1,15}$/.test(id) || url.searchParams.has("i"))
      return;
    return {
      kind: "service",
      addresses: [...new Set([country, ...countries])].map(
        (c) => `https://music.apple.com/${c}/album/${id}`,
      ),
      name:
        parts.length === at + 3
          ? parts[at + 1]!.replace(/-/g, " ").slice(0, 200)
          : "",
    };
  },

  "deezer.com": (parts) => {
    const [kind, id = ""] = /^[a-z]{2}$/.test(parts[0] ?? "")
      ? parts.slice(1)
      : parts;
    return kind === "album" && /^\d{1,15}$/.test(id)
      ? {
          kind: "service",
          addresses: [`https://www.deezer.com/album/${id}`],
          name: "",
        }
      : undefined;
  },

  "music.youtube.com": ([kind, page = ""], url) => {
    const id =
      kind === "playlist"
        ? (url.searchParams.get("list") ?? "")
        : kind === "browse"
          ? page
          : "";
    return onYoutube.test(id) || /^MPREb_[\w-]{5,40}$/.test(id)
      ? { kind: "youtube", id }
      : undefined;
  },

  // Short ones say nothing: where they lead is only known by opening them.
  "spotify.link": () => undefined,
  "spotify.app.link": () => undefined,
  "spoti.fi": () => undefined,
  "link.deezer.com": () => undefined,
  "deezer.page.link": () => undefined,
  "dzr.page.link": () => undefined,
};

/** null for a text that is no link to one of these services, "other" for one that is, but not to an album. */
export function albumLink(text: string): AlbumLink | "other" | null {
  const trimmed = text.trim();
  let url: URL;
  let parts: string[];
  try {
    // `URL.parse` is missing on older phones.
    url = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  if (!Object.hasOwn(services, host)) return null;
  return services[host]!(parts, url) ?? "other";
}
