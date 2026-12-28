export interface Language {
  id: number;
  name: string;
}
export type Source =
  | "unknown"
  | "cam"
  | "telesync"
  | "telecine"
  | "workprint"
  | "dvd"
  | "tv"
  | "webdl"
  | "webrip"
  | "bluray"
  | "tvraw"
  | "blurayraw";
export type Modifier =
  "none" | "regional" | "screener" | "rawhd" | "brdisk" | "remux";
export interface Quality {
  id: number;
  name: string;
  source: Source;
  resolution: number;
  modifier: Modifier;
}
export type Detection = "unknown" | "name" | "extension";
export interface QualityModel {
  quality: Quality;
  revision: { version: number; real: number; isRepack: boolean };
  sourceDetection: Detection;
  resolutionDetection: Detection;
  modifierDetection: Detection;
  revisionDetection: Detection;
}
export type Kind = "movie" | "series";
export interface SeriesInfo {
  season: number;
  episodes?: number[];
  airDate?: string;
  dailyPart?: number;
  fullSeason?: boolean;
  partialSeason?: boolean;
  seasonPart?: number;
  multiSeason?: boolean;
  seasonExtra?: boolean;
  splitEpisode?: boolean;
  miniSeries?: boolean;
  special?: boolean;
  absoluteEpisodes?: number[];
  specialAbsoluteEpisodes?: number[];
  titleWithoutYear?: string;
  allTitles?: string[];
  releaseTokens?: string;
}
export interface ParsedRelease {
  kind: Kind;
  titles: string[];
  year?: number;
  edition?: string;
  quality: QualityModel;
  languages: Language[];
  videoCodec?: string;
  hdr?: string;
  audioCodec?: string;
  audioChannels?: string;
  releaseGroup?: string;
  releaseHash?: string;
  hardcodedSubs?: string;
  imdbId?: string;
  tmdbId?: number;
  part?: number;
  series?: SeriesInfo;
  originalTitle: string;
  releaseTitle: string;
  simpleReleaseTitle: string;
}
