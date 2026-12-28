const bounded = (p: string) =>
  new RegExp(`(?:^|[^a-z0-9])(?:${p})(?:[^a-z]|$)`, "i");
const table = (rows: [string, string][]) =>
  rows.map(([p, label]) => [bounded(p), label] as const);

const video = table([
  ["x[ ._-]?265|h[ ._-]?265|hevc", "H.265"],
  ["x[ ._-]?264|h[ ._-]?264|avc(?:hd)?", "H.264"],
  ["av1", "AV1"],
  ["vc[ ._-]?1", "VC-1"],
  ["mpeg[ ._-]?2", "MPEG-2"],
  ["vp9", "VP9"],
  ["xvid", "XviD"],
  ["divx", "DivX"],
]);
const audio = table([
  ["truehd", "TrueHD"],
  ["dts[ ._-]?hd[ ._-]?(?:ma|master(?:[ ._-]?audio)?)", "DTS-HD MA"],
  ["dts[ ._-]?hd[ ._-]?(?:hra|hr)", "DTS-HD HRA"],
  ["dts[ ._:-]?x", "DTS:X"],
  ["dts[ ._-]?hd", "DTS-HD"],
  ["dts(?:[ ._-]?es)?", "DTS"],
  ["ddp|dd\\+|e[ ._-]?ac[ ._-]?3|dolby[ ._-]?digital[ ._-]?plus", "DDP"],
  ["dd|ac[ ._-]?3|dolby[ ._-]?digital", "DD"],
  ["(?:he[ ._-]?)?aac(?:[ ._-]?lc)?", "AAC"],
  ["flac", "FLAC"],
  ["opus", "Opus"],
  ["mp3", "MP3"],
  ["l?pcm", "PCM"],
]);
const atmos = bounded("atmos");
const dv = bounded("dv|dovi|dolby[ ._-]?vision");
const hdr10plus = /(?:^|[^a-z0-9])hdr10(?:\+|[ ._-]?plus)/i;
const hdr10 = bounded("hdr10");
const hdr = bounded("hdr");
const hlg = bounded("hlg");
const channels = /(?<![0-9a-z])([1-8])[. ]([01])(?![0-9a-z])/i;

export function parseMedia(name: string) {
  const videoCodec = video.find(([p]) => p.test(name))?.[1] ?? "";
  const base = hdr10plus.test(name)
    ? "HDR10+"
    : hdr10.test(name)
      ? "HDR10"
      : hdr.test(name)
        ? "HDR"
        : hlg.test(name)
          ? "HLG"
          : "";
  const range = !dv.test(name)
    ? base
    : base && base !== "HLG"
      ? `Dolby Vision ${base}`
      : "Dolby Vision";
  let audioCodec = "";
  let end = 0;
  for (const [p, label] of audio) {
    const m = p.exec(name);
    if (m) {
      audioCodec = label;
      end = m.index + m[0].length;
      break;
    }
  }
  if (atmos.test(name)) {
    if (audioCodec === "") audioCodec = "Atmos";
    else if (["TrueHD", "DDP", "DD"].includes(audioCodec))
      audioCodec += " Atmos";
  }
  const layout = audioCodec
    ? channels.exec(name.slice(Math.max(end - 1, 0)))
    : null;
  return {
    videoCodec,
    hdr: range,
    audioCodec,
    audioChannels: layout ? `${layout[1]}.${layout[2]}` : "",
  };
}
