# Kestrel Silo plugin in TypeScript

Proof that a Silo plugin written in TypeScript on Bun works. The Go plugin
(`cmd/kestrel-silo`, `internal/silo`) is still the one Kestrel releases: the
capability methods here are stand-ins until Kestrel's new API exists.

Silo publishes a Go SDK only, so `src/serve.ts` speaks its go-plugin protocol.
`hostcheck` runs the compiled plugin under the Go host, set up as silo-server
does it.

```sh
bun install
bun run check       # types
bun run hostcheck   # both builds under the Go host; needs Go
bun run generate    # after changing proto/
```

`proto/silo` is copied from silo-plugin-sdk v0.44.0, the version silo-server
uses (Apache-2.0, see `proto/silo/LICENSE`).

## What Silo does, and what breaks if it changes

- No AutoMTLS and no broker multiplexing. The plugin refuses AutoMTLS.
- Silo hands over a `RuntimeHost` address on the broker stream. Kestrel calls
  nothing on it, so dialling back is not written.
- All calls share one HTTP/2 connection. Build with Bun 1.5: 1.4.5 refuses calls
  once about 10 MB of answers are in flight.

## Build

Measured with Bun 1.5.0 on linux-x64:

| Build          | Executable | Start to first answer | Memory at 2 s / 30 s |
| -------------- | ---------- | --------------------- | -------------------- |
| `build`        | 161 MB     | 250 ms                | 198 MB / 41 MB       |
| `--aot`        | 82 MB      | 120 ms                | 33 MB / 34 MB        |
| `build:aot`    | 60 MB      | 90 ms                 | 32 MB / 32 MB        |

`build:aot` is what a release should ship: Silo stores the binary in its
database. [`--aot`](https://bun.com/docs/compiler/aot) is experimental, only
builds for the platform it runs on (so each of Silo's three platforms needs its
own machine) and makes built-in objects read-only, so run `hostcheck` after
adding a dependency or a method.
