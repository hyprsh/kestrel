# Kestrel server (TypeScript)

The new server, on Bun 1.5. So far it has the database, the HTTP core of the API, the Log, the background loops, the event
stream, accounts and part of the settings. It does nothing with media yet; the Go server is still Kestrel.

```sh
bun install
bun run dev        # on :7676, database in ../.dev/server
bun test
bun run test:aot   # the same tests, compiled ahead of time, as CI runs them
bun run check      # types, lint, format
bun run build      # dist/kestrel, one executable
```

It reads `KESTREL_PORT`, `KESTREL_BASE_URL`, `KESTREL_CONFIG_DIR`, `KESTREL_DATA_DIR` (where the Root folders start
out), `KESTREL_API_KEY`, `KESTREL_CONFIG_FILE`, `KESTREL_TMDB_API_KEY`, `KESTREL_TVDB_API_KEY` and `UMASK`.
`kestrel reset-password [--password-stdin]` sets a new admin password while the server runs.

## API

The contract is TypeScript: `src/api/contract/`, one file per area, imported by the server, the web app and the Silo
plugin. There is no spec to edit and nothing to generate; `{base}/api/v2/openapi.json` is built from it for outside
scripts. To add a route:

1. Declare it in your area's contract file with `route()` and the schemas in `schema.ts`.
2. Answer it with `handle()` (`src/api/router.ts`), which types the parameters, query, body and reply from the route.
   Throw a `Problem` to refuse. The third argument names what open tabs refetch afterwards.
3. Return the handlers from your module and add them in `createApp` (`src/app.ts`), which has `history`, `jobs`,
   `stream`, `documents`, `configFile` and `keys` to give them.

For a reply that is not JSON, give the route a `contentType` and return a `Response`. For a second success status, set
`status` in the context.

The router asks a `Guard` who is calling, refuses everything but the public routes without a login, and checks `Origin`
on writes. The guard is the accounts (`src/auth/accounts.ts`): a session cookie, `X-Api-Key` or a trusted reverse
proxy's login header.

`history.record()` writes the Log and tells the open streams; a request or a loop's pass supplies the trigger.
`jobs.add()` registers a loop, `jobs.kick()` wakes it. `stream.snapshot()` adds a live state to `/stream`.

## Settings

Each section is one JSON document in the `settings` table (`src/settings/documents.ts`), read and changed with
`GET` and `PATCH {base}/api/v2/settings/{section}`. Declare both routes with `section()` in `contract/settings.ts` and
record what changed with `recordChange()`, which logs the keys and never the values.

To let the Config File declare something, add a `configSection()` to the list `createApp` applies
(`src/settings/sections.ts` has the first ones). It gets the value already checked against its schema, runs in one
transaction with every other section, and throws to stop the start. A secret is named as `<field>_env` and read with
`secretFrom()`. A write to what the file declares is refused with `configFile.refuse()`.

## Database

`<config>/kestrel.db`, through `bun:sqlite`. The schema is `src/db/migrations/0001_init.sql`, with its conventions at
the top; `PRAGMA user_version` counts the migrations run. A database that has data is copied to `backups/` before an
upgrade, and daily, keeping a week of copies. The Go server's database is refused and left alone: an existing install starts fresh and adopts the files on
disk.

Against the Go schema: one account and API key table instead of JSON in settings, every instant in Unix milliseconds,
foreign keys to plugin instances and Profiles, and no Slots. A Title has at most one HD and one UHD Version. Each Profile
belongs to one of the two, and `version_defaults` holds what a new Title gets (no row: off).

## Metadata

`src/metadata/` talks to TMDB and TheTVDB and caches posters. Nothing serves it yet; only its keys can be set
(`/settings/metadata`). The release build passes the project's keys (`--define KESTREL_EMBEDDED_TMDB_KEY` and
`..._TVDB_KEY`, see `keys.ts`).

## Build

`bun run build` compiles with [`--aot --trim`](https://bun.com/docs/compiler/aot). Bun calls `--aot` experimental, so
know what comes with it:

- It only builds for the platform it runs on: an arm64 and an x64 image each need a builder of their own.
- Built-in objects are read-only, which some packages do not survive. CI runs the tests compiled to catch that early.
- A type error fails the build.
- On Alpine the executable needs `libstdc++` and `libgcc`, which the base image lacks.

Measured on the first skeleton with Bun 1.5.0 on Linux x64:

| Build                  | Executable | Start to first ping | Idle memory |
| ---------------------- | ---------- | ------------------- | ----------- |
| `--compile`            | 161 MB     | 14 ms               | 25 MB       |
| `--compile --bytecode` | 163 MB     | 13 ms               | 25 MB       |
| `--aot`                | 72 MB      | 12 ms               | 26 MB       |
| `--aot --trim`         | 45 MB      | 11 ms               | 25 MB       |
