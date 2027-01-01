// Whether YouTube marks a video "made for kids". The Data API says so only with a key; the watch page does without one,
// by switching the miniplayer off for such a video. It is not documented, so a page that says neither is "unknown".
import { YoutubeRefused } from "./ytdlp.ts";

const maxBytes = 5 * 1024 * 1024;

/** 1 made for kids, 0 not, -1 the page does not say. Throws when the page cannot be had for now. */
export async function madeForKids(
  videoId: string,
  get: typeof fetch,
  signal?: AbortSignal,
): Promise<1 | 0 | -1> {
  const timeout = AbortSignal.timeout(30_000);
  const init: RequestInit = {
    redirect: "manual",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  let url = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  let response = await get(url, init);
  // YouTube may send a video's page on to another of its own addresses, and nowhere else is followed.
  for (let hops = 0; response.status >= 300 && response.status < 400; hops++) {
    const to = new URL(response.headers.get("location") ?? "", url);
    // Where Google asks whether one is a robot.
    if (to.pathname.startsWith("/sorry/")) throw new YoutubeRefused();
    if (hops === 3 || to.origin !== "https://www.youtube.com")
      throw new Error(`YouTube sent the page on to ${to.origin}${to.pathname}`);
    url = to.href;
    response = await get(url, init);
  }
  if (response.status === 429) throw new YoutubeRefused();
  if (response.status >= 500)
    throw new Error(`YouTube answered ${response.status}`);
  if (!response.ok || !response.body) return -1;
  const decoder = new TextDecoder();
  let page = "";
  let read = 0;
  for await (const chunk of response.body) {
    read += chunk.byteLength;
    if (read > maxBytes) break;
    // Kept to what a match can still span.
    page = page.slice(-100) + decoder.decode(chunk, { stream: true });
    const mode = /"playbackMode":"PLAYBACK_MODE_(ALLOW|PAUSED_ONLY)"/.exec(
      page,
    );
    if (mode) return mode[1] === "PAUSED_ONLY" ? 1 : 0;
  }
  return -1;
}
