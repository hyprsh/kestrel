// The columns the season table's rows share (VersionTable.tsx): the head row, a season's cells and an episode's cells line up.
import type { CSSProperties } from "react";

/** The most Versions a Title has (a library has at most four Slots). */
export const TRACKS = 4;

/**
 * The grid of one row for a Title with `versions` Versions, on a wide screen: the name column (taking what is left), one 104 px
 * column per Version and the 56 px column of the ⋯ menu. A phone's rows are not a grid.
 */
export function gridOf(versions: number): {
  className: string;
  style: CSSProperties;
} {
  const tracks = versions > 0 ? ` repeat(${versions}, 104px)` : "";
  return {
    className: "grid items-stretch",
    style: { gridTemplateColumns: `minmax(0,1fr)${tracks} 56px` },
  };
}
