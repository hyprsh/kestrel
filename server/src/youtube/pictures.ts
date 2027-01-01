// A channel's pictures, fetched from YouTube's picture hosts. Their links come from outside.

const hosts = /(^|\.)(googleusercontent\.com|ggpht\.com|ytimg\.com)$/;
const maxBytes = 20_000_000;

export interface Picture {
  bytes: Uint8Array;
  extension: "jpg" | "png";
}

/** The picture at `url`, or null when there is no link. Throws for anything that is not a JPEG or PNG from YouTube. */
export async function fetchPicture(
  url: string,
  get: typeof fetch,
  signal?: AbortSignal,
): Promise<Picture | null> {
  if (!url) return null;
  const at = new URL(url);
  if (at.protocol !== "https:" || !hosts.test(at.hostname))
    throw new Error(`not a YouTube picture: ${at.hostname}`);
  const timeout = AbortSignal.timeout(60_000);
  const response = await get(at.href, {
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  return readPicture(response);
}

/** The JPEG or PNG an answer holds. Throws for anything else. */
export async function readPicture(response: Response): Promise<Picture> {
  if (!response.ok || !response.body)
    throw new Error(`the picture answered ${response.status}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > maxBytes) throw new Error("the picture is too large");
    parts.push(part);
  }
  const bytes = Buffer.concat(parts);
  if (bytes[0] === 0xff && bytes[1] === 0xd8)
    return { bytes, extension: "jpg" };
  if (bytes.subarray(1, 4).toString() === "PNG")
    return { bytes, extension: "png" };
  throw new Error("the picture is neither a JPEG nor a PNG");
}
