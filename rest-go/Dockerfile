# Build a static binary, then run it on distroless as a user other than root.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/rest-go .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/rest-go /rest-go
# Secrets are not in the image: set PURPLEUME_API_SECRET and ADMIN_PASSCODE
# in the environment of the container.
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/rest-go"]
