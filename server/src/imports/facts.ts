// What the API says about a stored file, read off its parse and probe snapshots.
import type { AudioTrack, Info } from "../probe/probe.ts";
import { parseMedia } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import { languageName } from "./languages.ts";

export interface FileFactsView {
  quality: string | null;
  /** The audio languages ffprobe found, in English, in track order. */
  languages: string[];
  video_codec: string | null;
  hdr: string | null;
  audio_codec: string | null;
  audio_channels: string | null;
  release_group: string | null;
}

const read = <T>(json: string | null): T | null =>
  json ? (JSON.parse(json) as T) : null;

export const qualityOf = (parsed: string | null): string | null =>
  read<ParsedRelease>(parsed)?.quality.quality.name || null;

const videoCodecs: Record<string, string> = {
  h264: "H.264",
  hevc: "H.265",
  h265: "H.265",
  av1: "AV1",
  vc1: "VC1",
  mpeg2video: "MPEG2",
  vp9: "VP9",
};

/** An ffprobe audio track as the parser names it, with the codec profile for DTS-HD and Atmos. */
function audioCodec({ codec, profile }: AudioTrack): string {
  const p = profile.toLowerCase();
  const atmos = p.includes("atmos") ? " Atmos" : "";
  if (codec === "eac3") return `DDP${atmos}`;
  if (codec === "truehd") return `TrueHD${atmos}`;
  if (codec === "dts")
    return p.includes("dts-hd ma")
      ? "DTS-HD MA"
      : p.includes("dts-hd hra")
        ? "DTS-HD HRA"
        : p.includes("dts:x") || p.includes("dts-x")
          ? "DTS:X"
          : "DTS";
  if (codec.startsWith("pcm_")) return "PCM";
  return (
    { aac: "AAC", ac3: "DD", flac: "FLAC", opus: "Opus", mp3: "MP3" }[codec] ??
    ""
  );
}

const layouts: Record<number, string> = {
  1: "1.0",
  2: "2.0",
  3: "2.1",
  4: "4.0",
  5: "5.0",
  6: "5.1",
  7: "6.1",
  8: "7.1",
};

/** The release name gives what it states; the probe, when it has a fact, replaces it, since it describes the file. */
export function factsOf(file: {
  parsed_release: string | null;
  probe: string | null;
  release_name: string;
}): FileFactsView {
  const parsed = read<ParsedRelease>(file.parsed_release);
  const info = read<Info>(file.probe);
  const named = parsed ?? parseMedia(file.release_name);
  let video = named.videoCodec ?? "";
  let hdr = named.hdr ?? "";
  let audio = named.audioCodec ?? "";
  let channels = named.audioChannels ?? "";
  if (info) {
    video = videoCodecs[info.videoCodec] ?? video;
    // "Dolby Vision HDR10" and "HDR10+" in the name say more than the probe does.
    if (
      info.hdr &&
      !(info.hdr === "Dolby Vision" && hdr.startsWith("Dolby Vision")) &&
      !(info.hdr === "HDR10" && hdr === "HDR10+")
    )
      hdr = info.hdr;
    const track = info.audio.find((t) => t.default) ?? info.audio[0];
    if (track) {
      const probed = audioCodec(track);
      // ffprobe's plain "DTS" must not replace the name's more exact "DTS-HD MA".
      if (probed && !audio.startsWith(probed)) audio = probed;
      channels = layouts[track.channels] ?? channels;
    }
  }
  return {
    quality: parsed?.quality.quality.name || null,
    languages: [
      ...new Set(
        (info?.audio ?? []).flatMap((t) =>
          t.language ? [languageName(t.language)] : [],
        ),
      ),
    ],
    video_codec: video || null,
    hdr: hdr || null,
    audio_codec: audio || null,
    audio_channels: channels || null,
    release_group: parsed?.releaseGroup || null,
  };
}
