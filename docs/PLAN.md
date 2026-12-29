# Plan

What is left since the TypeScript Kestrel replaced the Go one, what comes later and what is left out.

## Left to do

- Parser and scoring test data can't be recorded again: the recorders were Go (`scripts/portfixtures` and `scripts/regen-*-golden.sh` at tag `v0.17.0`). Port them before moving to a newer TRaSH snapshot or upstream parser.
- `KESTREL_LOG_LEVEL` is not read, until there are log levels.
- Not ported from the Go version, if still wanted:
  - `next_search_at` on a Version, so the time of the next search.
  - One Log entry for a bulk change (each Title writes its own), a Log entry of its own for pausing and resuming
    Grabs (it reads "Settings changed"), naming who asked for a bulk search or "Search all Wanted", and a deadline
    on the manual search.
  - Reusing a search's answers for a moment (`reuse.go` at tag `v0.17.0`) and the log of skipped Releases (`skips.go`).
  - "Upgrade wanted" on a row and "Upgrading to Cutoff" or "At Cutoff" on a Title page (the API does not say
    whether a file is below the Cutoff).
  - How many indexers a manual search asked, manual search of several chosen episodes (it searches their season),
    "checking N files" while an Import runs, and saying at once that an Upgrade search had nothing to look for.
  - On Activity, the episodes and the Release count of the search running now (it names the Title, and the season
    where it is one).
  - Gzip on the API's JSON answers.

## Wanted, not built yet

- Free up space, after the screen that suggests and deletes (#675): a trash with undo, dropping an unused 4K or HD copy,
  swapping in a smaller file, automatic rules.

## Deferred

- Music: find, download and file albums (#673).
- Audiobooks (#676).
- Follow YouTube channels and playlists, and sign in for members-only videos (#677).

## Left out

- IMDb and Rotten Tomatoes ratings. Neither has a free API, and OMDb needs a key from every user. TMDB's score is shown.
- Torrents. Usenet only.
- Changing Custom Format Scores. Profiles use TRaSH's.
