# The Go token server (go/), as the example to deploy. The other languages
# follow the same shape: one process, POST /token, GET /healthz, PORT.
FROM golang:1.24.4-bookworm AS build
WORKDIR /src
COPY go/go.mod go/*.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /token-server .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /token-server /token-server
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/token-server"]
