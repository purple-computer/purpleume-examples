# Install the gems in one stage (Puma compiles a C extension), run the app on
# the slim Ruby image as a user without privileges. Secrets are not in the
# image: set them in the container's environment (see .env.example).
FROM ruby:3.4.13-slim-trixie AS build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV BUNDLE_DEPLOYMENT=1 BUNDLE_WITHOUT=test BUNDLE_PATH=/usr/local/bundle
COPY Gemfile Gemfile.lock ./
RUN bundle install && rm -rf /usr/local/bundle/cache

FROM ruby:3.4.13-slim-trixie
WORKDIR /app
ENV BUNDLE_DEPLOYMENT=1 BUNDLE_WITHOUT=test BUNDLE_PATH=/usr/local/bundle RACK_ENV=production PORT=8080
COPY --from=build /usr/local/bundle /usr/local/bundle
COPY Gemfile Gemfile.lock config.ru app.rb cli.rb ./
COPY lib lib
COPY public public
RUN useradd --system --uid 10001 --no-create-home app
USER 10001
EXPOSE 8080
CMD ["sh", "-c", "exec bundle exec puma --port \"$PORT\" config.ru"]
