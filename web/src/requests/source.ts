// A Request's source as people read it, wherever a Request is shown: the Overview's Recent requests,
// the Requests screen and a Title's "Requested by". The server writes the Log's line by the same rule
// (sourceName in server/src/requests), so all of them say "via Silo".

/** "Silo" for the source "silo", "Jellyseerr" for "jellyseerr", "Watchlist" for "plex_watchlist". */
export const sourceName = (source: string) =>
  source === "plex_watchlist"
    ? "Watchlist"
    : source.charAt(0).toUpperCase() + source.slice(1);
