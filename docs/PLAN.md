# Plan

Kestrel is being rewritten in TypeScript on Bun. This is what comes later, and what was decided on the way.

## The rewrite

- A clean break: the API, database schema and config may be redesigned.
- How existing installs move over (an import tool or a fresh start) is not decided.
- Rewrite work collects on the `rewrite` branch.
- The web UI moves to shadcn on Base UI, the docs to Starlight, and CI is cut to a minimum.

## Wanted, not built yet

- Music: find, download and file albums (#71).
- Maintenance: propose storage clean-up and smaller Versions from watch history (#363).
- Torrents: qBittorrent, Torznab and several download clients (#523).

## Left out

- IMDb and Rotten Tomatoes ratings. Neither has a free API, and OMDb needs a key from every user. TMDB's score is shown.

## How the Go version decided things

A starting point for the rewrite, which may change any of them.

- Movies take their metadata from TMDB. Series take seasons and episodes from TheTVDB in aired order, because indexers and Sonarr libraries number that way.
- Files have a fixed naming scheme with the Slot's label. The admin defines up to four Slots.
- One household Primary Language drives Profiles, parsing and search.
- Release parsing is a port of Radarr's and Sonarr's parsers, because TRaSH's Custom Formats are written against their output.
- A Profile is a recipe (resolution, release family, language) backed by a TRaSH profile, with the household's own limits on top.
- Automatic searches ask indexers by priority group, to spare small API quotas.
- A Release naming an episode TheTVDB does not list yet adds a placeholder episode.
- No job queue: periodic loops work out what is due from the data itself.
- The API is spec first. Live updates are one event stream that says what to refetch.
- A config file can declare settings, which the UI then can't change.
- Plugins are compiled in, behind stateless, data-only contracts.
- Silo sends Requests through its own router plugin, not by Kestrel posing as Radarr or Sonarr.
