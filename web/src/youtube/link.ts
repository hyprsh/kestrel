export type LinkKind = "video" | "playlist" | "channel";

/**
 * What a YouTube link's address names; null for any other text. It follows `parseLink` in the server's `youtube/links.ts`,
 * which has the last word.
 */
export function linkKind(text: string): LinkKind | null {
  const [, short, path = "", search] =
    /^(?:https?:\/\/)?(?:(youtu\.be)|(?:www\.|m\.)?youtube\.com)\/([^\s?#]+)(?:\?([^\s#]*))?(?:#\S*)?$/i.exec(
      text.trim(),
    ) ?? [];
  const params = new URLSearchParams(search);
  const video = (id: string) =>
    /^[\w-]{11}$/.test(id) ? ("video" as const) : null;
  let parts: string[];
  try {
    parts = path.split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
  const [first, second = ""] = parts;
  if (short) return video(first);
  if (first === "watch") return video(params.get("v") ?? "");
  if (first === "shorts" || first === "live") return video(second);
  // YouTube makes mixes and queues up as it goes, and "Watch later" and "Liked videos" need a login.
  if (first === "playlist")
    return /^(?!RD|TL|WL$|LL$)[\w-]{2,64}$/.test(params.get("list") ?? "")
      ? "playlist"
      : null;
  const name = first.startsWith("@")
    ? first.slice(1)
    : ["channel", "c", "user"].includes(first)
      ? second
      : "";
  return /^[\p{L}\p{M}\p{N}._-]{1,100}$/u.test(name) ? "channel" : null;
}
