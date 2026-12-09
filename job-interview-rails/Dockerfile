# syntax=docker/dockerfile:1

# The gems, built with the same Ruby as the final image.
FROM ruby:3.4.7-slim-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV BUNDLE_DEPLOYMENT=1 \
    BUNDLE_PATH=/usr/local/bundle \
    BUNDLE_WITHOUT=development:test
COPY Gemfile Gemfile.lock ./
RUN bundle install && rm -rf /usr/local/bundle/ruby/*/cache
COPY . .
# The CSS and JavaScript (with the vendored @purpleume/rtc) get fingerprinted
# names in public/assets. No secret is needed to build them.
RUN RAILS_ENV=production SECRET_KEY_BASE_DUMMY=1 ruby bin/rails assets:precompile

FROM ruby:3.4.7-slim-bookworm
RUN useradd --uid 10001 --create-home app
WORKDIR /app
ENV RAILS_ENV=production \
    BUNDLE_DEPLOYMENT=1 \
    BUNDLE_PATH=/usr/local/bundle \
    BUNDLE_WITHOUT=development:test \
    PORT=8080
COPY --from=build /usr/local/bundle /usr/local/bundle
COPY --from=build --chown=app:app /app /app
# Secrets are not in the image: set PURPLEUME_API_SECRET, INTERVIEWER_PASSCODE,
# RECORDER_URL, RECORDER_SECRET, PURPLEUME_WEBHOOK_SECRET and REDIS_URL in the
# container's environment. The recorder has its own image (recorder/Dockerfile).
USER app
EXPOSE 8080
CMD ["ruby", "bin/rails", "server", "-b", "0.0.0.0"]
