// Reads a video file's streams with ffprobe and interprets them.
import { classOfSize, type ResolutionClass } from "../scoring/resolution.ts";

export interface AudioTrack {
  codec: string;
  channels: number;
  /** ffprobe's codec profile ("DTS-HD MA", "Dolby TrueHD + Dolby Atmos"); "" when it names none. */
  profile: string;
  /** Canonical ISO 639-2/T; "" when the track is untagged. */
  language: string;
  default: boolean;
}

export interface Info {
  size: number;
  durationMs: number;
  hasVideo: boolean;
  width: number;
  height: number;
  videoCodec: string;
  hdr: "" | "HDR10" | "HLG" | "Dolby Vision";
  audio: AudioTrack[];
}

export const classOf = (info: Info): ResolutionClass =>
  classOfSize(info.width, info.height);

/** There is no ffprobe. Imports stall on it rather than blocklisting the Release. */
export class NotInstalled extends Error {
  override name = "NotInstalled";
  constructor() {
    super("ffprobe not installed");
  }
}

/** Reads one video file; throws when it is unreadable. */
export type Prober = (path: string, signal?: AbortSignal) => Promise<Info>;

export const ffprobe: Prober = async (path, signal) =>
  parseProbe(await run(path, signal));

async function run(path: string, signal?: AbortSignal): Promise<string> {
  const bin = Bun.which("ffprobe");
  if (!bin) throw new NotInstalled();
  const child = Bun.spawn(
    [bin, "-v", "error", "-show_format", "-show_streams", "-of", "json", path],
    { stdout: "pipe", stderr: "ignore", signal },
  );
  const [out, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`ffprobe ${path} exited with ${code}`);
  return out;
}

/** What an Import of music needs to know of a file. */
export interface AudioInfo {
  durationMs: number;
  /** "" for a file without sound. */
  codec: string;
  bitrate: number;
  bitDepth: number;
  /** From the tags; null or "" when they do not say. */
  disc: number | null;
  track: number | null;
  title: string;
}

/** Reads one music file; throws when it is unreadable. */
export type AudioProber = (
  path: string,
  signal?: AbortSignal,
) => Promise<AudioInfo>;

export const ffprobeAudio: AudioProber = async (path, signal) =>
  parseAudio(await run(path, signal));

const maxTag = 500;

/** The same output for a music file. Ogg and Opus have their tags on the stream, the others on the file. */
export function parseAudio(json: string): AudioInfo {
  const out = JSON.parse(json) as {
    streams?: Stream[];
    format?: {
      duration?: string;
      bit_rate?: string;
      tags?: Record<string, string>;
    };
  };
  const stream = out.streams?.find((s) => s.codec_type === "audio");
  const tags = new Map(
    Object.entries({ ...stream?.tags, ...out.format?.tags }).map(
      ([name, value]) => [name.toLowerCase(), String(value)],
    ),
  );
  // "3" or "3/12".
  const count = (name: string) =>
    Number(/^\s*(\d{1,4})(?!\d)/.exec(tags.get(name) ?? "")?.[1] ?? 0) || null;
  return {
    durationMs: Math.round((Number(out.format?.duration) || 0) * 1000),
    codec: stream?.codec_name ?? "",
    bitrate: Number(stream?.bit_rate) || Number(out.format?.bit_rate) || 0,
    bitDepth: Number(stream?.bits_per_raw_sample) || 0,
    disc: count("disc") ?? count("discnumber"),
    track: count("track") ?? count("tracknumber"),
    title: (tags.get("title") ?? "").trim().slice(0, maxTag),
  };
}

interface Stream {
  codec_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  channels?: number;
  profile?: string;
  bit_rate?: string;
  bits_per_raw_sample?: string;
  color_transfer?: string;
  tags?: Record<string, string>;
  disposition?: Record<string, number>;
  side_data_list?: { side_data_type?: string }[];
}

function hdrOf(s: Stream): Info["hdr"] {
  if (s.side_data_list?.some((d) => d.side_data_type?.includes("DOVI")))
    return "Dolby Vision";
  return s.color_transfer === "smpte2084"
    ? "HDR10"
    : s.color_transfer === "arib-std-b67"
      ? "HLG"
      : "";
}

/** `ffprobe -show_format -show_streams -of json` output. A file without a video stream has hasVideo false. */
export function parseProbe(json: string): Info {
  const out = JSON.parse(json) as {
    streams?: Stream[];
    format?: { duration?: string; size?: string };
  };
  const info: Info = {
    size: Number(out.format?.size) || 0,
    durationMs: Math.round((Number(out.format?.duration) || 0) * 1000),
    hasVideo: false,
    width: 0,
    height: 0,
    videoCodec: "",
    hdr: "",
    audio: [],
  };
  for (const s of out.streams ?? []) {
    if (s.codec_type === "video" && !info.hasVideo) {
      Object.assign(info, {
        hasVideo: true,
        width: s.width ?? 0,
        height: s.height ?? 0,
        videoCodec: s.codec_name ?? "",
        hdr: hdrOf(s),
      });
    } else if (s.codec_type === "audio") {
      info.audio.push({
        codec: s.codec_name ?? "",
        channels: s.channels ?? 0,
        profile: s.profile ?? "",
        language: normalizeLanguage(s.tags?.language ?? ""),
        default: s.disposition?.default === 1,
      });
    }
  }
  return info;
}

// The ISO 639-2/B codes that some muxers write, to the /T codes used everywhere else.
const bibliographic: Record<string, string> = {
  fre: "fra",
  ger: "deu",
  dut: "nld",
  chi: "zho",
  cze: "ces",
  gre: "ell",
  per: "fas",
  alb: "sqi",
  arm: "hye",
  baq: "eus",
  bur: "mya",
  geo: "kat",
  ice: "isl",
  mac: "mkd",
  mao: "mri",
  may: "msa",
  rum: "ron",
  slo: "slk",
  tib: "bod",
  wel: "cym",
};

/** The canonical lowercase ISO 639-2/T code of a language tag, or "" for an untagged track. */
export function normalizeLanguage(tag: string): string {
  const code = tag.trim().toLowerCase();
  return code === "und" ? "" : (bibliographic[code] ?? code);
}

/**
 * The languages to use, and whether the probe was inconclusive: no track carries a language, or every one is English or
 * untagged while the parsed languages include another. Then the parsed ones stand.
 */
export function resolveLanguages(
  parsed: string[],
  tracks: AudioTrack[],
): { languages: string[]; inconclusive: boolean } {
  const probed = [
    ...new Set(tracks.flatMap((t) => (t.language ? [t.language] : []))),
  ];
  const englishOnly = probed.every((l) => l === "eng");
  if (!probed.length || (englishOnly && parsed.some((l) => l !== "eng")))
    return { languages: parsed, inconclusive: true };
  return { languages: probed, inconclusive: false };
}

// A file shorter than these is not the whole Movie or episode.
export const movieFloorMs = 40 * 60_000;
export const episodeFloorMs = 3 * 60_000;

/** At least half the Movie's runtime, or the floor when the runtime is unknown. */
export const durationPlausible = (
  durationMs: number,
  runtimeMinutes: number | null,
) =>
  runtimeMinutes
    ? durationMs * 2 >= runtimeMinutes * 60_000
    : durationMs >= movieFloorMs;

/**
 * A Series' runtime is its broadcast slot, which short segments fill several of. Up to half an hour, only a file as
 * short as a sample or a trailer is refused; a longer episode is at least half the runtime.
 */
export const episodePlausible = (
  durationMs: number,
  runtimeMinutes: number | null,
) =>
  durationMs >=
  (runtimeMinutes && runtimeMinutes > 30
    ? runtimeMinutes * 30_000
    : Math.min(episodeFloorMs, (runtimeMinutes || Infinity) * 30_000));
