// Kestrel's background loops in words, by the server's loop name: one place for the
// Background jobs section, "Running now" and the top bar's indicator.

export type JobWords = {
  /** The loop's name in Background jobs: "Download check". */
  label: string;
  /** What it does: "Follows the download client's progress". */
  does: string;
  /** When its schedule has a busy cadence, when that applies: "while downloading". */
  busy?: string;
  /** What it is doing while a pass runs, for "Running now": "Polling the download client". */
  running: string;
  /** The same, short enough for the top bar: "Polling…". */
  short: string;
};

const jobs: Record<string, JobWords> = {
  downloads: {
    label: "Download check",
    does: "Follows the download client's progress",
    busy: "while downloading",
    running: "Polling the download client",
    short: "Polling…",
  },
  import: {
    label: "Import",
    does: "Imports finished downloads",
    running: "Importing finished Grabs",
    short: "Importing…",
  },
  search: {
    label: "Search pass",
    does: "Searches the Wanted Versions and those due an Upgrade",
    running: "Searching for Wanted and Upgrades",
    short: "Searching…",
  },
  health: {
    label: "Health",
    does: "Runs the health checks",
    running: "Running the health checks",
    short: "Checking health…",
  },
  rss: {
    label: "RSS",
    does: "Checks indexers' new Releases",
    running: "Reading the indexers' RSS feeds",
    short: "Reading RSS feeds…",
  },
  "space-trash": {
    label: "Trash",
    does: "Deletes files for good after 7 days in Free up space's trash",
    running: "Emptying the trash",
    short: "Emptying the trash…",
  },
  prune: {
    label: "Prune",
    does: "Deletes routine Log events older than 30 days and expired sessions",
    running: "Pruning old Log entries",
    short: "Pruning the Log…",
  },
  refresh: {
    label: "Metadata refresh",
    does: "Refreshes Titles' metadata",
    running: "Refreshing metadata",
    short: "Refreshing metadata…",
  },
  trash: {
    label: "TRaSH sync",
    does: "Checks for newer TRaSH Custom Formats and profiles",
    running: "Updating the TRaSH snapshot",
    short: "Updating TRaSH…",
  },
  plays: {
    label: "Play history",
    does: "Records who watched what on Silo",
    running: "Reading what was watched",
    short: "Reading history…",
  },
  youtube: {
    label: "YouTube downloads",
    does: "Downloads what was asked for from YouTube",
    running: "Downloading from YouTube",
    short: "Downloading…",
  },
  "youtube-follow": {
    label: "YouTube follows",
    does: "Looks for new videos in the channels and playlists you follow",
    running: "Looking for new YouTube videos",
    short: "Checking YouTube…",
  },
  "youtube-details": {
    label: "YouTube details",
    does: "Fills in descriptions and pictures of YouTube videos",
    running: "Reading details from YouTube",
    short: "Reading YouTube…",
  },
  "youtube-update": {
    label: "yt-dlp update",
    does: "Updates the YouTube downloader",
    running: "Updating yt-dlp",
    short: "Updating yt-dlp…",
  },
  "watch-ahead": {
    label: "Watch-ahead",
    does: "Adds the next seasons of series you are watching",
    running: "Adding next seasons to watch ahead",
    short: "Watching ahead…",
  },
  backup: {
    label: "Backup",
    does: "Copies the database into the backups folder and keeps the last 7",
    running: "Backing up the database",
    short: "Backing up…",
  },
  updates: {
    label: "Updates",
    does: "Asks GitHub for a newer Kestrel release",
    running: "Checking for a new Kestrel release",
    short: "Checking for updates…",
  },
};

/** A loop's words; a loop this SPA does not know yet goes by its name. */
export function jobWords(name: string): JobWords {
  return (
    jobs[name] ?? { label: name, does: "", running: name, short: `${name}…` }
  );
}
