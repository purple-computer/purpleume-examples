# A static binary on distroless, run as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/podcast-recorder .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/podcast-recorder /podcast-recorder
USER nonroot:nonroot
# The recordings go to the container's own disk; a redeploy deletes them.
WORKDIR /home/nonroot
ENV PORT=8080 RECORDINGS_DIR=/home/nonroot/recordings
EXPOSE 8080
ENTRYPOINT ["/podcast-recorder"]
