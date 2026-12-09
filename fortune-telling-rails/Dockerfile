# syntax=docker/dockerfile:1
# The app on Puma, as a user without root, on $PORT (8080). No secret is
# built into the image: they come from the environment when it runs.

FROM ruby:3.4.13-slim-bookworm AS base
WORKDIR /app
ENV RAILS_ENV=production \
    BUNDLE_DEPLOYMENT=1 \
    BUNDLE_PATH=/usr/local/bundle \
    BUNDLE_WITHOUT=development:test

FROM base AS build
RUN apt-get update -qq && \
    apt-get install --no-install-recommends -y build-essential libyaml-dev pkg-config && \
    rm -rf /var/lib/apt/lists /var/cache/apt/archives
COPY Gemfile Gemfile.lock ./
RUN bundle install && rm -rf ~/.bundle "${BUNDLE_PATH}"/ruby/*/cache
COPY . .
# Fingerprinted copies of the stylesheet and the scripts, in public/assets.
RUN SECRET_KEY_BASE_DUMMY=1 bin/rails assets:precompile

FROM base
RUN groupadd --system --gid 1000 app && \
    useradd app --uid 1000 --gid 1000 --create-home --shell /bin/false
COPY --from=build --chown=app:app "${BUNDLE_PATH}" "${BUNDLE_PATH}"
COPY --from=build --chown=app:app /app /app
USER 1000:1000
ENV PORT=8080
EXPOSE 8080
CMD ["bin/rails", "server", "-b", "0.0.0.0"]
