# Plan

What is left before the TypeScript Kestrel replaces the Go one on `main`, what comes later and what is left out.

## Left of the switch

- The image (Docker releases wait), with the release and edge workflows.
- Parser and scoring test data can't be recorded again: the recorders were Go (`scripts/portfixtures` and `scripts/regen-*-golden.sh` on `main`). Port them before moving to a newer TRaSH snapshot or upstream parser.
- `KESTREL_LOG_LEVEL` is not read, until there are log levels.
- Releasing the Silo plugin's binaries (one build machine per platform) with `silo-repository.json`.
- Not ported from the Go version, if still wanted:
  - `next_search_at` on a Version, so the time of the next search.
  - One Log entry for a bulk change (each Title writes its own), a Log entry of its own for pausing and resuming
    Grabs (it reads "Settings changed"), naming who asked for a bulk search or "Search all Wanted", and a deadline
    on the manual search.
  - Reusing a search's answers for a moment (`reuse.go` on `main`) and the log of skipped Releases (`skips.go`).
  - "Upgrade wanted" on a row and "Upgrading to Cutoff" or "At Cutoff" on a Title page (the API does not say
    whether a file is below the Cutoff), and what the last search found, on the Overview's Searching card.
  - How many indexers a manual search asked, manual search of several chosen episodes (it searches their season),
    "checking N files" while an Import runs, and saying at once that an Upgrade search had nothing to look for.
  - On Activity, the episodes and the Release count of the search running now (it names the Title, and the season
    where it is one).
  - Gzip on the API's JSON answers.

## Wanted, not built yet

- Music: find, download and file albums (#71).
- Maintenance: propose storage clean-up and smaller Versions from watch history (#363).
- Torrents: qBittorrent, Torznab and several download clients (#523).

## Left out

- IMDb and Rotten Tomatoes ratings. Neither has a free API, and OMDb needs a key from every user. TMDB's score is shown.
