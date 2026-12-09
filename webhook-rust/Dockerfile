# Build the binary with Cargo, run it on distroless as a user without
# privileges. Secrets are not in the image: set them in the container's
# environment (see .env.example).
FROM rust:1.97.1-slim-trixie AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src src
RUN cargo build --release --locked && mkdir -p /out/data && cp target/release/webhook-rust /out/

FROM gcr.io/distroless/cc-debian13:nonroot
COPY --from=build /out/webhook-rust /usr/local/bin/webhook-rust
# The SQLite file lives in /data: mount a disk there to keep it across deploys.
COPY --from=build --chown=65532:65532 /out/data /data
ENV EVENTS_DB=/data/events.db
ENV PORT=8080
EXPOSE 8080
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/webhook-rust"]
