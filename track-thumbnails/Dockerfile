# Build the program, then run it on Debian with ffmpeg as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/track-thumbnails .

FROM debian:trixie-20261123-slim
# ffmpeg comes from a fixed day of the Debian archive (snapshot.debian.org),
# so every build gets the same version: 7.1.6 of Debian 13. To move on, change
# SNAPSHOT and FFMPEG_VERSION together. It decodes VP8 and H.264 and writes JPEG.
ARG SNAPSHOT=20261207T000000Z
ARG FFMPEG_VERSION=7:7.1.6-0+deb13u1
RUN printf '%s\n' \
      'Types: deb' \
      "URIs: http://snapshot.debian.org/archive/debian/${SNAPSHOT}" \
      'Suites: trixie' \
      'Components: main' \
      'Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg' \
      '' \
      'Types: deb' \
      "URIs: http://snapshot.debian.org/archive/debian-security/${SNAPSHOT}" \
      'Suites: trixie-security' \
      'Components: main' \
      'Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg' \
      > /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Retries=5 update \
 && apt-get install -y --no-install-recommends -o Acquire::Retries=5 \
      "ffmpeg=${FFMPEG_VERSION}" ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY --from=build /out/track-thumbnails /usr/local/bin/track-thumbnails
# The thumbnails go to /tmp/thumbnails; only the latest one per room is kept.
USER 10001:10001
WORKDIR /tmp
ENV PORT=8080 THUMB_DIR=/tmp/thumbnails
EXPOSE 8080
CMD ["track-thumbnails"]
