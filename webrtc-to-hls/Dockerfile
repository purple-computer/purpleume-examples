# Build the program, then run it on Debian with ffmpeg as a user other than root.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/webrtc-to-hls .

FROM debian:trixie-20261123-slim
# ffmpeg comes from a fixed day of the Debian archive (snapshot.debian.org),
# so every build gets the same version: 7.1.6 of Debian 13. To move on, change
# SNAPSHOT and FFMPEG_VERSION together. Debian's ffmpeg includes libx264 (GPL).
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
 && rm -rf /var/lib/apt/lists/* \
 && ffmpeg -hide_banner -encoders | grep -q libx264

COPY --from=build /out/webrtc-to-hls /usr/local/bin/webrtc-to-hls
# The playlist and the segments go to /tmp/hls; the program deletes old ones.
USER 10001:10001
WORKDIR /tmp
ENV PORT=8080
EXPOSE 8080
CMD ["webrtc-to-hls", "-dir", "/tmp/hls"]
