# frozen_string_literal: true

# Started by Puma: `bundle exec puma config.ru` (see the Dockerfile).
require "rack/session"
require_relative "app"

$stdout.sync = true
TokenApp.configure_from(ENV)
warn "Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more): /api/login and /api/token answer 500 until then" unless TokenApp.settings.ready

# Rack signs and encrypts the session cookie with a key made from
# SESSION_SECRET. When it is unset, this example derives the key from the API
# key secret, so that it needs no second secret; with your own application,
# set SESSION_SECRET, and rotating the API key then signs nobody out.
seed = [ENV.fetch("SESSION_SECRET", ""), TokenApp.settings.api_secret].find { |s| !s.empty? } || SecureRandom.hex(32)
session_secret = OpenSSL::HMAC.hexdigest("SHA256", seed, "token-ruby session v1")
use Rack::Session::Cookie,
    key: "token_ruby_session",
    secret: session_secret,
    same_site: :lax,
    httponly: true,
    secure: ENV["SESSION_COOKIE_SECURE"] == "1",
    expire_after: 8 * 3600

run TokenApp
