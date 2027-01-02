// The YouTube links Kestrel takes. Only the ids are kept and the address is built here, so nothing else of what was
// pasted reaches yt-dlp.

export type Link =
  | { kind: "video"; id: string; list: string }
  | { kind: "playlist"; id: string }
  /** `path` is the channel's own part of the address: `@name`, `channel/UC…`, `c/name` or `user/name`. */
  | { kind: "channel"; path: string };

const hosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
]);
const videoId = /^[A-Za-z0-9_-]{11}$/;
const listId = /^[A-Za-z0-9_-]{2,64}$/;
const channelName = /^[\p{L}\p{M}\p{N}._-]{1,100}$/u;

/** A list a person made. YouTube makes mixes ("RD…") and queues ("TL…") up as it goes, and "WL" and "LL" need a login. */
const realList = (id: string) =>
  listId.test(id) && !/^(RD|TL)/.test(id) && id !== "WL" && id !== "LL";

export function parseLink(text: string): Link | null {
  const trimmed = text.trim();
  const url = URL.parse(
    /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
  );
  if (!url || !hosts.has(url.hostname.toLowerCase())) return null;
  let parts: string[];
  try {
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const list = url.searchParams.get("list") ?? "";
  const video = (id: string): Link | null =>
    videoId.test(id)
      ? { kind: "video", id, list: realList(list) ? list : "" }
      : null;
  const [first = "", second = ""] = parts;
  if (url.hostname.toLowerCase() === "youtu.be") return video(first);
  if (first === "watch") return video(url.searchParams.get("v") ?? "");
  if (first === "shorts" || first === "live") return video(second);
  if (first === "playlist")
    return realList(list) ? { kind: "playlist", id: list } : null;
  if (first.startsWith("@") && channelName.test(first.slice(1)))
    return { kind: "channel", path: first };
  if (["channel", "c", "user"].includes(first) && channelName.test(second))
    return { kind: "channel", path: `${first}/${second}` };
  return null;
}

export const videoUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
export const playlistUrl = (id: string) =>
  `https://www.youtube.com/playlist?list=${id}`;
/** An album on YouTube Music: its page ("MPREb_…") or its list. */
export const albumUrl = (id: string) =>
  `https://music.youtube.com/${id.startsWith("MPREb_") ? "browse/" : "playlist?list="}${id}`;
export const channelUrl = (
  path: string,
  tab: "about" | "videos" | "playlists",
) =>
  `https://www.youtube.com/${path.split("/").map(encodeURIComponent).join("/").replace("%40", "@")}/${tab}`;
