# The server (operator page and tokens) as a static binary on distroless, run
# as a user other than root. The robot program in robot/ runs on the robot.
# Secrets come from the environment at run time, never from the image.
FROM golang:1.26.11-trixie AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/robot-teleop .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/robot-teleop /robot-teleop
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/robot-teleop"]
