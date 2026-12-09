# The recorder: a static Go binary on distroless, as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/recorder .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/recorder /recorder
# Mount a disk here, or upload the files to your storage when a recording
# ends: a container's own disk is lost on every deploy.
ENV PORT=8080 RECORDINGS_DIR=/tmp/recordings
USER nonroot
EXPOSE 8080
ENTRYPOINT ["/recorder"]
