import { parseMedia } from "./media";
import { parseMovie, parseMoviePath } from "./movie";
import { parseSeries, parseSeriesPath } from "./series";
import type { Kind, ParsedRelease } from "./types";

const withMedia = (p: ParsedRelease | null, name: string) => p && Object.assign(p, parseMedia(name.trim()));

/** null when the name is not a release of that kind */
export const parse = (name: string, kind: Kind) =>
  withMedia(kind === "movie" ? parseMovie(name, false) : parseSeries(name), name);

export const parsePath = (path: string, kind: Kind) =>
  withMedia(kind === "movie" ? parseMoviePath(path) : parseSeriesPath(path), path);
