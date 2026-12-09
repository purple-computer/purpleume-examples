# syntax=docker/dockerfile:1
# A release of the Phoenix app (mix release), run as user app on $PORT
# (8080 by default). No secret is built into the image: they come from the
# environment at run time.

# The builder and the runner use the same Debian, so the release's Erlang
# runtime finds the libraries it was built against.
FROM hexpm/elixir:1.18.4-erlang-27.3.4-debian-bookworm-20260610-slim AS build
WORKDIR /app
ENV MIX_ENV=prod
RUN mix local.hex --force && mix local.rebar --force
COPY mix.exs mix.lock ./
RUN mix deps.get --only prod
COPY config/config.exs config/prod.exs config/
RUN mix deps.compile
COPY lib lib
COPY priv priv
COPY config/runtime.exs config/
RUN mix release

FROM debian:bookworm-20260610-slim
RUN apt-get update -y && \
    apt-get install -y --no-install-recommends libstdc++6 openssl libncurses6 ca-certificates && \
    rm -rf /var/lib/apt/lists/*
ENV LANG=C.UTF-8 PORT=8080
WORKDIR /app
RUN useradd --system --uid 1000 --home-dir /app --shell /usr/sbin/nologin app
COPY --from=build --chown=app:app /app/_build/prod/rel/token_phoenix ./
USER 1000:1000
EXPOSE 8080
CMD ["/app/bin/token_phoenix", "start"]
