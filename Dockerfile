# syntax=docker/dockerfile:1

# 1. The web app and the server executable. `--aot` only compiles for the platform it runs on, so an image for another
# architecture is built on that architecture (.github/workflows/image.yml).
FROM oven/bun:1.5.0-alpine AS build
ARG VERSION=dev
ARG COMMIT=
WORKDIR /src
COPY package.json bun.lock bunfig.toml ./
COPY server/package.json server/
COPY web/package.json web/
COPY silo-plugin/package.json silo-plugin/
COPY docs-site/package.json docs-site/
COPY scripts/demo/package.json scripts/demo/
RUN bun install --frozen-lockfile --filter kestrel-server --filter kestrel-web
COPY server server
COPY web web
RUN bun run --cwd web build
# The project's TMDB and TheTVDB keys are secrets, so they stay out of the build's record: --silent keeps `bun run`
# from echoing the command.
RUN --mount=type=secret,id=TMDB_API_KEY --mount=type=secret,id=TVDB_API_KEY \
    bun run --silent --cwd server build \
    --define KESTREL_VERSION="\"$VERSION\"" \
    --define KESTREL_COMMIT="\"$(printf %.7s "$COMMIT")\"" \
    --define KESTREL_EMBEDDED_TMDB_KEY="\"$(cat /run/secrets/TMDB_API_KEY 2>/dev/null)\"" \
    --define KESTREL_EMBEDDED_TVDB_KEY="\"$(cat /run/secrets/TVDB_API_KEY 2>/dev/null)\""

# 2. yt-dlp's own build for musl, checked against the release's sums. Kestrel keeps a copy of it up to date by itself.
FROM alpine:3.24 AS ytdlp
ARG YTDLP_VERSION=2026.12.12
ARG TARGETARCH
RUN set -e; \
    case "$TARGETARCH" in arm64) file=yt-dlp_musllinux_aarch64 ;; *) file=yt-dlp_musllinux ;; esac; \
    url="https://github.com/yt-dlp/yt-dlp/releases/download/$YTDLP_VERSION"; \
    wget -q "$url/$file" "$url/SHA2-256SUMS"; \
    grep " $file\$" SHA2-256SUMS | sha256sum -c -; \
    install -m 755 "$file" /yt-dlp

# 3. The image: Alpine with ffmpeg (for ffprobe and yt-dlp), QuickJS (which yt-dlp reads YouTube with), tzdata, su-exec
# and the C++ libraries the executable needs.
FROM alpine:3.24
RUN apk add --no-cache ffmpeg quickjs tini tzdata su-exec libstdc++ libgcc
COPY --from=ytdlp /yt-dlp /usr/local/bin/yt-dlp
COPY --from=build /src/server/dist/kestrel /usr/local/bin/kestrel
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --from=build /src/server/THIRD_PARTY_NOTICES.md /usr/share/doc/kestrel/THIRD_PARTY_NOTICES.md

ENV KESTREL_PORT=7676 \
    KESTREL_CONFIG_DIR=/config \
    KESTREL_DATA_DIR=/data \
    UMASK=002 \
    TZ=UTC
EXPOSE 7676

# busybox wget; the shell form expands KESTREL_PORT and KESTREL_BASE_URL at run time.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${KESTREL_PORT}${KESTREL_BASE_URL}/ping" || exit 1

# Kestrel is not an init: tini reaps what a stopped yt-dlp leaves behind.
ENTRYPOINT ["/sbin/tini", "--", "entrypoint.sh"]
CMD ["kestrel"]
