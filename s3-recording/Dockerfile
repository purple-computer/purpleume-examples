# A static binary on distroless, run as a user other than root.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/s3-recording .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/s3-recording /s3-recording
USER nonroot:nonroot
# The files wait on the container's disk until they are uploaded.
WORKDIR /home/nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/s3-recording", "-dir", "/home/nonroot"]
