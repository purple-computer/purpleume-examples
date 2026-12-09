# A static binary on distroless, run as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/audio-recording . \
 && mkdir -p /out/data/recordings

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/audio-recording /audio-recording
# The recordings. Mount a disk at /data to keep them across deploys.
COPY --from=build --chown=65532:65532 /out/data /data
USER nonroot:nonroot
ENV PORT=8080 RECORD_DIR=/data/recordings
EXPOSE 8080
ENTRYPOINT ["/audio-recording"]
