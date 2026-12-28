import { re } from "./patterns.ts";
import type { Match } from "./rx.ts";
import type { Kind, Modifier, Quality, QualityModel, Source } from "./types.ts";

const q = (
  id: number,
  name: string,
  source: Source,
  resolution: number,
  modifier: Modifier = "none",
): Quality => ({
  id,
  name,
  source,
  resolution,
  modifier,
});

/** Radarr's table, by name */
const M: Record<string, Quality> = Object.fromEntries(
  [
    q(0, "Unknown", "unknown", 0),
    q(24, "WORKPRINT", "workprint", 0),
    q(25, "CAM", "cam", 0),
    q(26, "TELESYNC", "telesync", 0),
    q(27, "TELECINE", "telecine", 0),
    q(28, "DVDSCR", "dvd", 480, "screener"),
    q(29, "REGIONAL", "dvd", 480, "regional"),
    q(1, "SDTV", "tv", 480),
    q(2, "DVD", "dvd", 0),
    q(23, "DVD-R", "dvd", 480, "remux"),
    q(4, "HDTV-720p", "tv", 720),
    q(9, "HDTV-1080p", "tv", 1080),
    q(16, "HDTV-2160p", "tv", 2160),
    q(8, "WEBDL-480p", "webdl", 480),
    q(5, "WEBDL-720p", "webdl", 720),
    q(3, "WEBDL-1080p", "webdl", 1080),
    q(18, "WEBDL-2160p", "webdl", 2160),
    q(12, "WEBRip-480p", "webrip", 480),
    q(14, "WEBRip-720p", "webrip", 720),
    q(15, "WEBRip-1080p", "webrip", 1080),
    q(17, "WEBRip-2160p", "webrip", 2160),
    q(20, "Bluray-480p", "bluray", 480),
    q(21, "Bluray-576p", "bluray", 576),
    q(6, "Bluray-720p", "bluray", 720),
    q(7, "Bluray-1080p", "bluray", 1080),
    q(19, "Bluray-2160p", "bluray", 2160),
    q(30, "Remux-1080p", "bluray", 1080, "remux"),
    q(31, "Remux-2160p", "bluray", 2160, "remux"),
    q(22, "BR-DISK", "bluray", 1080, "brdisk"),
    q(10, "Raw-HD", "tv", 1080, "rawhd"),
  ].map((x) => [x.name, x]),
);

/** Sonarr's table, by name */
const S: Record<string, Quality> = Object.fromEntries(
  [
    q(0, "Unknown", "unknown", 0),
    q(1, "SDTV", "tv", 480),
    q(12, "WEBRip-480p", "webrip", 480),
    q(8, "WEBDL-480p", "webdl", 480),
    q(2, "DVD", "dvd", 480),
    q(13, "Bluray-480p", "bluray", 480),
    q(22, "Bluray-576p", "bluray", 576),
    q(4, "HDTV-720p", "tv", 720),
    q(14, "WEBRip-720p", "webrip", 720),
    q(5, "WEBDL-720p", "webdl", 720),
    q(6, "Bluray-720p", "bluray", 720),
    q(9, "HDTV-1080p", "tv", 1080),
    q(15, "WEBRip-1080p", "webrip", 1080),
    q(3, "WEBDL-1080p", "webdl", 1080),
    q(7, "Bluray-1080p", "bluray", 1080),
    q(10, "Raw-HD", "tvraw", 1080),
    q(16, "HDTV-2160p", "tv", 2160),
    q(17, "WEBRip-2160p", "webrip", 2160),
    q(18, "WEBDL-2160p", "webdl", 2160),
    q(19, "Bluray-2160p", "bluray", 2160),
    q(20, "Bluray-1080p Remux", "blurayraw", 1080),
    q(21, "Bluray-2160p Remux", "blurayraw", 2160),
  ].map((x) => [x.name, x]),
);

const exts = (table: Record<string, Quality>, spec: [string, string][]) =>
  new Map<string, Quality>(
    spec.flatMap(([name, list]) =>
      list.split(" ").map((e) => [`.${e}`, table[name]!] as const),
    ),
  );
const SD =
  "m4v 3gp nsv ty strm rm rmvb m3u ifo mov qt divx xvid bivx nrg pva wmv asf asx ogm ogv m2v avi bin dat dvr-ms mpg mpeg mp4 avc vp3 svq3 nuv viv dv fli flv wpl";
const movieExt = exts(M, [
  ["Unknown", "webm"],
  ["SDTV", `${SD} ts wtv`],
  ["DVD", "img iso vob"],
  ["WEBDL-720p", "mkv mk3d"],
  ["Bluray-720p", "m2ts"],
]);
const seriesExt = exts(S, [
  ["Unknown", "webm"],
  ["SDTV", SD],
  ["DVD", "img iso vob"],
  ["HDTV-720p", "mkv ts wtv"],
  ["Bluray-720p", "m2ts"],
]);

export const isMovieExt = (e: string) => movieExt.has(e);
export const isSeriesExt = (e: string) => seriesExt.has(e);

/** System.IO.Path.GetExtension */
export function pathExtension(path: string): string {
  for (let i = path.length - 1; i >= 0; i--) {
    if (path[i] === ".") return i === path.length - 1 ? "" : path.slice(i);
    if (path[i] === "/") return "";
  }
  return "";
}
const lastDotExtension = (p: string) => {
  const i = p.lastIndexOf(".");
  return i === -1 || i === p.length - 1 ? "" : p.slice(i);
};

/** the qualities a kind knows, without Unknown and the ones from a cinema */
export const qualities = (kind: Kind) =>
  Object.values(kind === "movie" ? M : S).filter(
    (x) =>
      x.name !== "Unknown" &&
      !["cam", "telesync", "telecine", "workprint"].includes(x.source),
  );

const fresh = (quality: Quality): QualityModel => ({
  quality,
  revision: { version: 1, real: 0, isRepack: false },
  sourceDetection: "unknown",
  resolutionDetection: "unknown",
  modifierDetection: "unknown",
  revisionDetection: "unknown",
});

const fold = (s: string, sub: string) =>
  s.toLowerCase().includes(sub.toLowerCase());

const resolutions = [360, 480, 540, 576, 720, 1080, 2160];
function resolution(kind: Kind, name: string): number {
  const m = (
    kind === "movie" ? re.resolutionRegex : re.resolutionRegexSeries
  ).match(name);
  const alt = re.alternativeResolutionRegex.match(name);
  for (const r of resolutions) if (m?.group(`R${r}p`) !== undefined) return r;
  return alt?.group("R2160p") !== undefined ? 2160 : 0;
}

const movieSources =
  "bluray webdl webrip hdtv bdrip brrip dvdr dvd dsr regional scr ts tc cam wp pdtv sdtv tvrip".split(
    " ",
  );
const seriesSources =
  "bluray webdl webrip hdtv bdrip brrip dvd dsr pdtv sdtv tvrip".split(" ");

function lastSource(kind: Kind, s: string): string | undefined {
  const m: Match | undefined = (
    kind === "movie" ? re.sourceRegex : re.sourceRegexSeries
  )
    .matchAll(s)
    .at(-1);
  return (
    m &&
    (kind === "movie" ? movieSources : seriesSources).find(
      (g) => m.group(g) !== undefined,
    )
  );
}

function modifiers(kind: Kind, name: string, normalized: string): QualityModel {
  const result = fresh((kind === "movie" ? M : S).Unknown!);
  const v = (kind === "movie" ? re.versionRegex : re.versionRegexSeries)
    .match(normalized)
    ?.group("version");
  const version = v === undefined ? undefined : /^\d$/.test(v) ? Number(v) : 0;
  const set = (n: number) => {
    result.revision.version = n;
    result.revisionDetection = "name";
  };
  if (version !== undefined) set(version);
  if (re.properRegex.isMatch(normalized))
    set(version === undefined ? 2 : version + 1);
  if (re.repackRegex.isMatch(normalized)) {
    set(version === undefined ? 2 : version + 1);
    result.revision.isRepack = true;
  }
  const real = re.realRegex.matchAll(name).length;
  if (real > 0) {
    result.revision.real = real;
    result.revisionDetection = "name";
  }
  return result;
}

const low = (r: number) => r === 360 || r === 480 || r === 540;

/** The parts of the two parsers that read alike; "R" is a remux quality name. */
function parseName(kind: Kind, name: string): QualityModel {
  const movie = kind === "movie";
  const T = movie ? M : S;
  const normalized = name.replaceAll("_", " ").trim();
  const result = modifiers(kind, name, normalized);
  const done = (quality: string) => ((result.quality = T[quality]!), result);
  const remuxName = (r: number) =>
    movie ? `Remux-${r}p` : `Bluray-${r}p Remux`;

  let brDisk: boolean | undefined;
  const isBrDisk = () =>
    (brDisk ??= movie && re.brDiskRegex.isMatch(normalized));
  let remux: boolean | undefined;
  const isRemux = () =>
    (remux ??= movie
      ? re.remuxRegex.isMatch(normalized) ||
        re.germanRemuxRegex.isMatch(normalized)
      : re.remuxRegexSeries.isMatch(normalized));
  const codec = () =>
    (movie ? re.codecRegex : re.codecRegexSeries).match(normalized);

  if (
    (movie ? re.rawHDRegex : re.rawHDRegexSeries).isMatch(normalized) &&
    !isBrDisk()
  ) {
    result.sourceDetection = "name";
    result.resolutionDetection = "name";
    return done("Raw-HD");
  }

  const source = lastSource(kind, normalized);
  const res = resolution(kind, normalized);
  if (res !== 0) result.resolutionDetection = "name";
  const is = (r: number) => res === r || fold(normalized, `${r}p`);

  if (source !== undefined) {
    result.sourceDetection = "name";
    const byRes = (prefix: string, other: string) =>
      done([720, 1080, 2160].includes(res) ? `${prefix}-${res}p` : other);
    switch (source) {
      case "bluray": {
        if (isBrDisk()) return done("BR-DISK");
        const c = codec();
        if (c?.group("xvid") !== undefined || c?.group("divx") !== undefined)
          return done("Bluray-480p");
        if (res === 2160 || res === 1080)
          return done(isRemux() ? remuxName(res) : `Bluray-${res}p`);
        if (res === 720) return done("Bluray-720p");
        if (res === 576) return done("Bluray-576p");
        if (low(res)) return done("Bluray-480p");
        return done(isRemux() ? remuxName(1080) : "Bluray-720p");
      }
      case "webdl":
        return byRes(
          "WEBDL",
          name.includes("[WEBDL]") ? "WEBDL-720p" : "WEBDL-480p",
        );
      case "webrip":
        return byRes("WEBRip", "WEBRip-480p");
      case "scr":
        return done("DVDSCR");
      case "cam":
        return done("CAM");
      case "ts":
        result.quality = { ...T.TELESYNC!, resolution: res };
        return result;
      case "tc":
        return done("TELECINE");
      case "wp":
        return done("WORKPRINT");
      case "regional":
        return done("REGIONAL");
      case "hdtv":
        if (re.mpeg2Regex.isMatch(normalized)) return done("Raw-HD");
        return byRes("HDTV", name.includes("[HDTV]") ? "HDTV-720p" : "SDTV");
      case "bdrip":
      case "brrip":
        return byRes(
          "Bluray",
          movie && res === 576 ? "Bluray-576p" : "Bluray-480p",
        );
      case "dvdr":
        return done("DVD-R");
      case "dvd":
        return done("DVD");
      default: // pdtv, sdtv, dsr, tvrip
        if (is(1080)) return done("HDTV-1080p");
        if (is(720)) return done("HDTV-720p");
        if (re.highDefPdtvRegex.isMatch(normalized)) {
          result.resolutionDetection = "name";
          return done("HDTV-720p");
        }
        return done("SDTV");
    }
  }

  if (isRemux() && res !== 0) {
    result.sourceDetection = "unknown";
    if (res === 480 || res === 720) return done(`Bluray-${res}p`);
    if (res === 2160 || res === 1080) return done(remuxName(res));
  }

  const anime = re.animeBlurayRegex.isMatch(normalized);
  if (anime || re.animeWebDlRegex.isMatch(normalized)) {
    result.sourceDetection = "name";
    const found = (quality: string) => (
      (result.resolutionDetection = "name"),
      done(quality)
    );
    if (low(res) || res === 576 || fold(normalized, "480p"))
      return found(anime ? "DVD" : "WEBDL-480p");
    if (is(1080))
      return found(
        anime ? (isRemux() ? remuxName(1080) : "Bluray-1080p") : "WEBDL-1080p",
      );
    if (is(2160))
      return found(
        anime ? (isRemux() ? remuxName(2160) : "Bluray-2160p") : "WEBDL-2160p",
      );
    if (!anime) return done("WEBDL-720p");
    return done(isRemux() && res !== 720 ? remuxName(1080) : "Bluray-720p");
  }

  if (res !== 0) {
    let from: Source = "unknown";
    let modifier: Modifier = "none";
    if (isRemux()) {
      result.sourceDetection = "name";
      from = movie ? "bluray" : "blurayraw";
      if (movie) modifier = "remux";
    } else {
      const e = (movie ? movieExt : seriesExt).get(
        lastDotExtension(name).toLowerCase(),
      );
      if (e && e.name !== "Unknown") {
        result.sourceDetection = "extension";
        from = e.source;
      }
    }
    const [target, unknown] =
      res === 2160
        ? [2160, "HDTV-2160p"]
        : res === 1080
          ? [1080, "HDTV-1080p"]
          : res === 720
            ? [720, "HDTV-720p"]
            : [480, "SDTV"];
    result.resolutionDetection = "name";
    if (from === "unknown") return done(unknown);
    result.quality = movie
      ? findRadarr(from, target, modifier)
      : findSonarr(from, target);
    return result;
  }

  if (codec()?.group("x264") !== undefined) return done("SDTV");

  const sized = (token: string, bluray: string, other: string) => {
    result.resolutionDetection = "name";
    if (fold(normalized, "bluray")) {
      result.sourceDetection = "name";
      return done(bluray);
    }
    return done(token === "848x480" ? "SDTV" : other);
  };
  if (movie ? fold(normalized, "848x480") : normalized.includes("848x480")) {
    if (normalized.includes("dvd")) {
      result.resolutionDetection = "name";
      result.sourceDetection = "name";
      return done("DVD");
    }
    return sized("848x480", "Bluray-480p", "SDTV");
  }
  if (fold(normalized, "1280x720"))
    return sized("", "Bluray-720p", "HDTV-720p");
  if (fold(normalized, "1920x1080"))
    return sized("", "Bluray-1080p", "HDTV-1080p");
  for (const r of [720, 1080, 2160]) {
    if (fold(normalized, `bluray${r}p`)) {
      result.sourceDetection = "name";
      result.resolutionDetection = "name";
      return done(`Bluray-${r}p`);
    }
  }
  const other = re.otherSourceRegex.match(normalized);
  const found =
    other?.group("sdtv") !== undefined
      ? "SDTV"
      : other?.group("hdtv") !== undefined
        ? "HDTV-720p"
        : undefined;
  if (found) {
    result.sourceDetection = "name";
    return done(found);
  }
  return result;
}

// Radarr's QualitySource order
const ORDER: Source[] = [
  "unknown",
  "cam",
  "telesync",
  "telecine",
  "workprint",
  "dvd",
  "tv",
  "webdl",
  "webrip",
  "bluray",
  "tvraw",
  "blurayraw",
];
function findRadarr(source: Source, res: number, modifier: Modifier): Quality {
  const table = Object.values(M);
  const rank = (s: Source) => ORDER.indexOf(s);
  const exact = table.find(
    (x) =>
      x.source === source && x.resolution === res && x.modifier === modifier,
  );
  if (exact) return exact;
  const open = table.filter(
    (x) =>
      x.source === source &&
      x.resolution === 0 &&
      x.modifier === modifier &&
      x.id !== 0,
  );
  if (open.length === 1) return open[0]!;
  const above = open.find((x) => rank(x.source) >= rank(source));
  if (above) return above;
  return (
    table
      .filter(
        (x) =>
          x.modifier === modifier &&
          x.resolution === res &&
          rank(x.source) >= rank(source),
      )
      .sort((a, b) => rank(a.source) - rank(b.source))[0] ?? M.Unknown!
  );
}

const SORDER: Source[] = [
  "unknown",
  "tv",
  "tvraw",
  "webdl",
  "webrip",
  "dvd",
  "bluray",
  "blurayraw",
];
function findSonarr(source: Source, res: number): Quality {
  const table = Object.values(S).sort((a, b) => a.resolution - b.resolution);
  const exact = table.find((x) => x.source === source && x.resolution === res);
  if (exact) return exact;
  if (res < 720) {
    if (source === "tv") return S.SDTV!;
    if (source === "webdl") return S["WEBDL-480p"]!;
    if (source === "webrip") return S["WEBRip-480p"]!;
  }
  return (
    table
      .filter((x) => x.resolution === res)
      .sort((a, b) => SORDER.indexOf(a.source) - SORDER.indexOf(b.source))
      .find((x) => SORDER.indexOf(x.source) >= SORDER.indexOf(source)) ??
    S.Unknown!
  );
}

export const parseQualityName = (kind: Kind, name: string) =>
  parseName(kind, name);

export function parseQuality(kind: Kind, input: string): QualityModel {
  const T = kind === "movie" ? M : S;
  const name = input.trim();
  if (name === "") return fresh(T.Unknown!);
  const result = parseName(kind, name);
  if (result.quality.name === "Unknown" && !name.includes("\0")) {
    result.quality =
      (kind === "movie" ? movieExt : seriesExt).get(
        pathExtension(name).toLowerCase(),
      ) ?? T.Unknown!;
    result.sourceDetection = "extension";
    result.resolutionDetection = "extension";
    if (kind === "movie") result.modifierDetection = "extension";
  }
  return result;
}
