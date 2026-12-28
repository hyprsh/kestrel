# Kestrel server (TypeScript)

The new server, on Bun 1.5. So far it opens the database, migrates it and answers `{base}/ping`, and it can parse release
names and score them, which nothing calls yet. The Go server is still Kestrel.

```sh
bun install
bun run dev        # on :7676, database in ../.dev/server
bun test
bun run test:aot   # the same tests, compiled ahead of time, as CI runs them
bun run check      # types, lint, format
bun run build      # dist/kestrel, one executable
```

It reads `KESTREL_PORT`, `KESTREL_BASE_URL` and `KESTREL_CONFIG_DIR`.

## Release names and scoring

`src/release` reads names as Radarr (Movies) and Sonarr (series) do, and `src/scoring` scores them against TRaSH's
Custom Formats as `internal/scoring` does. Tests replay the data under `internal/*/testdata`, and CI diffs every answer
against the Go code:

```sh
go run server/test/parity/dump.go > /tmp/go.json   # both from the repository root
bun server/test/parity/compare.ts /tmp/go.json
```

The patterns in `src/release/patterns.gen.ts` are written from the Go parser by `go run server/test/parity/extract.go`,
and `src/scoring/trash.gen.ts`, which compiles TRaSH's files in, by `bun scripts/gen-trash.ts`.

Run `bun fmt` on `patterns.gen.ts` after writing it. A name over 512 characters is not read at all, and the few
patterns that backtrack for seconds in `RegExp` run on `src/release/engine.ts`, which has a deadline.

Matching differs from Go:

- After heavy backtracking `RegExp` answers "no match" without saying so. A negated condition then holds, where Go skips
  a condition that timed out. None of TRaSH's patterns is known to get there.
- Names with the letter `İ`, full-width digits or characters outside the Basic Multilingual Plane (emoji) can read
  differently.
- A .NET-only construct that TRaSH does not use today (`\p{L}`, `(?s)`, `\z`) rejects the snapshot.

## Database

`<config>/kestrel.db`, through `bun:sqlite`. The schema is `src/db/migrations/0001_init.sql`, with its conventions at
the top; `PRAGMA user_version` counts the migrations run. A database that has data is copied to `backups/` before an
upgrade. The Go server's database is refused and left alone: an existing install starts fresh and adopts the files on
disk.

Against the Go schema: one account and API key table instead of JSON in settings, every instant in Unix milliseconds,
foreign keys to plugin instances and Profiles, and no Slots. A Title has at most one HD and one UHD Version. Each Profile
belongs to one of the two, and `version_defaults` holds what a new Title gets (no row: off).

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
