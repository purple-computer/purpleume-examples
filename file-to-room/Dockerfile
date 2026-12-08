# The playout server with its own FFmpeg, for Railway, Render or any
# container host. Secrets come from the environment at run time, never from
# the image.
#
# FFmpeg is built from the 8.1.4 source release (checked against its SHA-256),
# because the whip muxer needs FFmpeg 8 built with OpenSSL, which Debian's
# package is not. Stay on 8.1 or later: 8.0.x makes DTLS certificates the
# media servers refuse about half the time. To move to another release,
# change FFMPEG_VERSION and FFMPEG_SHA256 together. libx264 makes this
# FFmpeg GPL.

FROM debian:bookworm-20261123-slim AS ffmpeg
ARG FFMPEG_VERSION=8.1.4
ARG FFMPEG_SHA256=8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential pkg-config nasm curl ca-certificates xz-utils \
      libx264-dev libopus-dev libssl-dev \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
RUN curl -fsSLo ffmpeg.tar.xz "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" \
 && echo "${FFMPEG_SHA256}  ffmpeg.tar.xz" | sha256sum -c - \
 && tar xf ffmpeg.tar.xz --strip-components=1 \
 && ./configure --prefix=/opt/ffmpeg --disable-debug --disable-doc --disable-ffplay \
      --enable-gpl --enable-version3 --enable-libx264 --enable-libopus --enable-openssl \
 && make -j"$(nproc)" \
 && make install \
 && /opt/ffmpeg/bin/ffmpeg -hide_banner -muxers | grep -q whip

FROM node:22.23.5-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22.23.5-bookworm-slim
COPY --from=ffmpeg /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe /usr/local/bin/
# The shared libraries FFmpeg was linked against; the last line fails the
# build if one is missing.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libx264-164 libopus0 libssl3 ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && ffmpeg -hide_banner -muxers | grep -q whip
ENV NODE_ENV=production PORT=8080 MEDIA_DIR=/app/media
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json app.mjs playout.mjs server.mjs ./
COPY public ./public
# Video files in media/ when the image is built are in the library; mount a
# volume at /app/media to add files without rebuilding.
COPY media ./media
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
