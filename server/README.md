# Kestrel server (TypeScript)

The new server, on Bun 1.5. So far it opens the database, migrates it and answers `{base}/ping`; the Go server is still
Kestrel.

```sh
bun install
bun run dev        # on :7676, database in ../.dev/server
bun test
bun run test:aot   # the same tests, compiled ahead of time
bun run check      # types, lint, format
bun run build      # dist/kestrel, one executable
```

It reads `KESTREL_PORT`, `KESTREL_BASE_URL` and `KESTREL_CONFIG_DIR`.

## Database

`<config>/kestrel.db`, through `bun:sqlite`. The schema is `src/db/migrations/0001_init.sql`, with its conventions at
the top; `PRAGMA user_version` counts the migrations run. A database that has data is copied to `backups/` before an
upgrade. The Go server's database is refused and left alone: an existing install starts fresh and adopts the files on
disk.

Against the Go schema: one account and API key table instead of JSON in settings, every instant in Unix milliseconds,
foreign keys to plugin instances and Profiles, and no Slots. A Title has at most one HD and one UHD Version. Each Profile
belongs to one of the two, and `version_defaults` holds what a new Title gets (no row: off).

## Build

`bun run build` uses `--compile --minify --bytecode`, and does not use `--aot` yet. Measured on this skeleton with Bun
1.5.0 on Linux x64:

| Build                  | Executable | Start to first ping | Idle memory |
| ---------------------- | ---------- | ------------------- | ----------- |
| `--compile`            | 161 MB     | 14 ms               | 25 MB       |
| `--compile --bytecode` | 163 MB     | 13 ms               | 25 MB       |
| `--aot`                | 72 MB      | 12 ms               | 26 MB       |
| `--aot --trim`         | 45 MB      | 11 ms               | 25 MB       |

`--aot` gives a much smaller executable and, at this size, nothing else. It is
[experimental](https://bun.com/docs/compiler/aot), and it only builds for the platform it runs on, so an arm64 and an
x64 image each need a builder of their own. It also makes built-in objects read-only, which some packages do not
survive. `bun run test:aot` and `bun run build:aot` work today; keep them working, and decide again once the release
name parser and scoring are ported, since they are where compiled code could matter.
