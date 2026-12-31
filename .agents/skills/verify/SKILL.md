---
name: verify
description: Check that Kestrel works after a change, before pushing.
---

# Verify Kestrel

The Silo plugin's host test needs Go, and the demo needs python3.

1. `bun install --frozen-lockfile`
2. `bun run check` must pass: format, types, lint, the tests of the server, web app and Silo plugin, the plugin under Silo's host, and the docs site.
3. `bun run build` must pass: the web app and the server executable, which the check does not build.
4. Start that executable with nothing set up, never on a real config or data directory:

   ```sh
   d="$(mktemp -d)"
   KESTREL_PORT=17676 KESTREL_CONFIG_DIR="$d/config" KESTREL_DATA_DIR="$d/data" server/dist/kestrel
   ```

   `curl -i http://127.0.0.1:17676/ping` answers 200. Stop it again.

5. After a change under `web/src` or to what the server answers, try it in the demo, with seeded data and fake providers:

   ```sh
   scripts/demo/demo.sh build . /tmp/kestrel-demo-bin
   scripts/demo/demo.sh start /tmp/kestrel-demo-bin
   bun test ./scripts/demo
   bun scripts/demo/sweep.mjs <out dir> [screen…]
   scripts/demo/demo.sh stop
   ```

   The sweep must report every screen `ok`. Look at the phone shots, and click through what you changed.

6. After a change to the `Dockerfile`, `.dockerignore`, `docker/` or the workspace's packages: `docker build -t kestrel:verify .`, then `docker run` it and see the container turn healthy.

What only real TMDB, TheTVDB, indexers, download clients and media servers can show stays unchecked. Say what you could not check.
