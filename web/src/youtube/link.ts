export type LinkKind = "video" | "playlist" | "channel";

const hosts = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"];

/**
 * What a YouTube link's address names; null for any other text. It follows `parseLink` in the server's `youtube/links.ts`,
 * which has the last word. That one's `URL.parse` is missing on older phones.
 */
export function linkKind(text: string): LinkKind | null {
  const trimmed = text.trim();
  let url: URL;
  let parts: string[];
  try {
    url = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!hosts.includes(url.hostname)) return null;
  const video = (id: string) =>
    /^[\w-]{11}$/.test(id) ? ("video" as const) : null;
  const [first = "", second = ""] = parts;
  if (url.hostname === "youtu.be") return video(first);
  if (first === "watch") return video(url.searchParams.get("v") ?? "");
  if (first === "shorts" || first === "live") return video(second);
  // YouTube makes mixes and queues up as it goes, and "Watch later" and "Liked videos" need a login.
  if (first === "playlist")
    return /^(?!RD|TL|WL$|LL$)[\w-]{2,64}$/.test(
      url.searchParams.get("list") ?? "",
    )
      ? "playlist"
      : null;
  const name = first.startsWith("@")
    ? first.slice(1)
    : ["channel", "c", "user"].includes(first)
      ? second
      : "";
  return /^[\p{L}\p{M}\p{N}._-]{1,100}$/u.test(name) ? "channel" : null;
}
