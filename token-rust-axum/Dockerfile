# syntax=docker/dockerfile:1
# The axum token server: built with the versions in Cargo.lock, run on a
# distroless image as a non-root user, on $PORT (8080 by default).
# No secret is built into the image: they come from the environment at run time.

FROM rust:1.97.1-slim-trixie AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY static ./static
RUN cargo build --release --locked

FROM gcr.io/distroless/cc-debian13:nonroot
COPY --from=build /src/target/release/token-rust-axum /usr/local/bin/token-rust-axum
ENV PORT=8080
EXPOSE 8080
USER nonroot
ENTRYPOINT ["/usr/local/bin/token-rust-axum"]
