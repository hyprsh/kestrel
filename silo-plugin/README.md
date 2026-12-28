# Kestrel Silo plugin in TypeScript

Kestrel's Silo plugin in TypeScript on Bun, speaking the new server's API with
its contract types (`server/src/api/contract/`). It replaces the Go plugin,
which `main` still releases.

| Capability          | File                | What it does                                                    |
| ------------------- | ------------------- | --------------------------------------------------------------- |
| `request_router.v1` | `src/router.ts`     | Silo Requests become Kestrel Requests; status and progress back |
| `issue_tracker.v1`  | `src/tracker.ts`    | A reported file becomes a Kestrel Report, which replaces it     |
| `scan_source.v1`    | `src/scansource.ts` | Silo Autoscan hears which Title folders changed                 |

Silo's 1080p tier asks for the HD Version and its 2160p tier for the UHD one; with
no UHD Profile picked on the connection or given to new Titles, it asks for HD.
The connection can pick a Profile per tier, a Root folder and Watch-ahead.

Silo publishes a Go SDK only, so `src/serve.ts` speaks its go-plugin protocol.
`hostcheck` runs the compiled plugin under the Go host, set up as silo-server
does it.

```sh
bun install
bun run check       # types and lint
bun run test        # the capabilities, against a fake Kestrel built on the contract
bun run hostcheck   # builds, then runs it under the Go host; needs Go
bun run generate    # src/gen from proto/; check, test and build do it too
```

`proto/silo` is copied from silo-plugin-sdk v0.44.0, the version silo-server
uses (Apache-2.0, see `proto/silo/LICENSE`).

## What Silo does, and what breaks if it changes

- Silo can cancel or decline a request whose `Fulfill` errored after Kestrel
  created its Request, and tells nobody, so Kestrel keeps a Request no one wants
  (checked at d31eecb).
  Needs attention offers to end it once Silo has stopped asking.
- No AutoMTLS and no broker multiplexing. The plugin refuses AutoMTLS.
- Silo hands over a `RuntimeHost` address on the broker stream. Kestrel calls
  nothing on it, so dialling back is not written.
- All calls share one HTTP/2 connection. Bun caps its memory at 10 MB by
  default and then refuses calls, so the cap is raised to 512 MB.
- Bun also drops the connection once 1000 acknowledgements of the host's pings
  and settings wait to be sent. On macOS arm64 (Bun 1.5.0) 1000 calls with
  64 KiB answers or 300 with 256 KiB reach that; linux-x64 has not shown it.
  Silo (checked at eed1fe4) reconciles requests and polls scan sources one call
  at a time, so only what people do at the same moment overlaps. Its answers
  are a few KB, apart from a poll's folder changes, at most about 2 MB.
  `hostcheck` therefore stops at 100 calls of 256 KiB. Look again if a method
  comes to answer with much more.

## Build

`bun run build` compiles ahead of time (`--aot --trim`), because Silo stores the
binary in its database. Measured with Bun 1.5.0 on linux-x64:

| Build          | Executable | Start to first answer | Memory at 2 s / 30 s |
| -------------- | ---------- | --------------------- | -------------------- |
| `--compile`    | 161 MB     | 250 ms                | 198 MB / 41 MB       |
| `--aot --trim` | 60 MB      | 90 ms                 | 32 MB / 32 MB        |

[`--aot`](https://bun.com/docs/compiler/aot) is experimental and makes built-in
objects read-only, so run `hostcheck` after adding a dependency or a method. It
only builds for the platform it runs on, so the release workflow builds and
host-checks each binary on a linux-x64, a linux-arm64 and a darwin-arm64
runner. The binary
also needs glibc, unlike the static Go one: Silo's Debian image has it, a
musl system such as Alpine does not.
