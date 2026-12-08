# A static binary on distroless, run as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/events-catchup . \
 && mkdir -p /out/data

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/events-catchup /events-catchup
# The state file (where the catch-up stopped). Mount a disk here to keep it
# across deploys.
COPY --from=build --chown=65532:65532 /out/data /data
USER nonroot:nonroot
ENV PORT=8080 STATE_FILE=/data/state.json
EXPOSE 8080
ENTRYPOINT ["/events-catchup"]
