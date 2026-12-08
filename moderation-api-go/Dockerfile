# A static binary on distroless, run as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/moderation-api .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/moderation-api /moderation-api
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/moderation-api"]
