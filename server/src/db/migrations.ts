import init from "./migrations/0001_init.sql" with { type: "text" };
import uhdEpisodes from "./migrations/0002_uhd_episodes.sql" with { type: "text" };
import plays from "./migrations/0003_plays.sql" with { type: "text" };
import tvdbLinks from "./migrations/0004_tvdb_links.sql" with { type: "text" };
import notInPack from "./migrations/0005_not_in_pack.sql" with { type: "text" };
import youtube from "./migrations/0006_youtube.sql" with { type: "text" };
import freeUpSpace from "./migrations/0007_free_up_space.sql" with { type: "text" };
import youtubeDetails from "./migrations/0008_youtube_details.sql" with { type: "text" };
import youtubeShows from "./migrations/0009_youtube_shows.sql" with { type: "text" };
import rereadPlays from "./migrations/0010_reread_plays.sql" with { type: "text" };
import trash from "./migrations/0011_trash.sql" with { type: "text" };
import watchlisted from "./migrations/0012_watchlisted.sql" with { type: "text" };
import droppedCopy from "./migrations/0013_dropped_copy.sql" with { type: "text" };
import music from "./migrations/0014_music.sql" with { type: "text" };
import albumGrabs from "./migrations/0015_album_grabs.sql" with { type: "text" };
import albumFiles from "./migrations/0016_album_files.sql" with { type: "text" };
import youtubeActivity from "./migrations/0017_youtube_activity.sql" with { type: "text" };
import blocklistAlbum from "./migrations/0018_blocklist_album.sql" with { type: "text" };
import youtubeFollows from "./migrations/0019_youtube_follows.sql" with { type: "text" };
import albumSearch from "./migrations/0020_album_search.sql" with { type: "text" };
import seasonReturns from "./migrations/0021_season_returns.sql" with { type: "text" };

// In order: a database's schema version is how many of these it has run. Listed by import so that
// `bun build --compile` puts them in the executable.
export const migrations: readonly string[] = [
  init,
  uhdEpisodes,
  plays,
  tvdbLinks,
  notInPack,
  youtube,
  freeUpSpace,
  youtubeDetails,
  youtubeShows,
  rereadPlays,
  trash,
  watchlisted,
  droppedCopy,
  music,
  albumGrabs,
  albumFiles,
  youtubeActivity,
  blocklistAlbum,
  youtubeFollows,
  albumSearch,
  seasonReturns,
];
