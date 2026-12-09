# A static binary on distroless, run as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/go-voice-agent .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/go-voice-agent /go-voice-agent
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/go-voice-agent"]
