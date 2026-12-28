# Kestrel Silo plugin in TypeScript

Proof that a Silo plugin written in TypeScript on Bun works. The Go plugin
(`cmd/kestrel-silo`, `internal/silo`) is still the one Kestrel releases: the
capability methods here are stand-ins until Kestrel's new API exists.

Silo publishes a Go SDK only, so `src/serve.ts` speaks its go-plugin protocol.
`hostcheck` runs the compiled plugin under the Go host, set up as silo-server
does it.

```sh
bun install
bun run hostcheck   # needs Go, until Silo ships a host that is not
bun run generate    # after changing proto/
```

`proto/silo` is copied from silo-plugin-sdk v0.44.0, the version silo-server
uses (Apache-2.0, see `proto/silo/LICENSE`).

## What Silo does, and what breaks if it changes

- No AutoMTLS and no broker multiplexing. The plugin refuses AutoMTLS.
- Silo hands over a `RuntimeHost` address on the broker stream. Kestrel calls
  nothing on it, so dialling back is not written.
- All calls share one HTTP/2 connection. Bun's default cap of 10 MB per session
  refused calls with 50 answers of 1 MB in flight, so it is raised.
