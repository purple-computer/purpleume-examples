# The camera server: a static binary on distroless, run as a user other than
# root. The Pis do not use this image (they run device/pi-camera.sh).
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/server /server
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/server"]
