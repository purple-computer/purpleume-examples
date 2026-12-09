# Build a static binary, then run it on distroless as a user other than root.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html join.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/app .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/app /app
# Secrets are not in the image: set PURPLEUME_API_SECRET, ADMIN_PASSCODE and
# ROOM_PASSCODE in the environment of the container.
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/app"]
