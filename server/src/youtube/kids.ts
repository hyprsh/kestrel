// Whether YouTube marks a video "made for kids". The Data API says so only with a key; the watch page does without one,
// by switching the miniplayer off for such a video. It is not documented, so a page that says neither is "unknown".
const maxBytes = 5 * 1024 * 1024;

/** 1 made for kids, 0 not, -1 the page does not say. Throws when the page cannot be had for now. */
export async function madeForKids(
  videoId: string,
  get: typeof fetch,
  signal?: AbortSignal,
): Promise<1 | 0 | -1> {
  const timeout = AbortSignal.timeout(30_000);
  const response = await get(
    `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
    {
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    },
  );
  if (response.status === 429 || response.status >= 500)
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
