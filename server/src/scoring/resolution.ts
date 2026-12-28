// The resolution classes: SD up to 576p, HD 720p to 1080p, UHD 2160p.
export type ResolutionClass = "sd" | "hd" | "uhd";

const RANGE: Record<ResolutionClass, [min: number, max: number]> = {
  sd: [0, 576],
  hd: [720, 1080],
  uhd: [2160, 2160],
};

/** null when the height is unknown */
export const classOfHeight = (height: number): ResolutionClass | null =>
  height <= 0 ? null : height > 1080 ? "uhd" : height > 576 ? "hd" : "sd";

/** the class of a probed frame size */
export const classOfSize = (width: number, height: number): ResolutionClass =>
  width >= 3200 || height >= 1800
    ? "uhd"
    : width >= 1200 || height >= 700
      ? "hd"
      : "sd";

/** whether the class's whole range lies inside a Profile's height bounds */
export const within = (
  c: ResolutionClass,
  minHeight: number,
  maxHeight: number,
) => RANGE[c][0] >= minHeight && RANGE[c][1] <= maxHeight;
