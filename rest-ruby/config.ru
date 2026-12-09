# frozen_string_literal: true

# Started by Puma: `bundle exec puma config.ru` (see the Dockerfile).
require_relative "app"

$stdout.sync = true
ConsoleApp.configure_from(ENV)
warn "Set PURPLEUME_API_SECRET (see .env.example)" if ENV.fetch("PURPLEUME_API_SECRET", "").strip.empty?
warn "Set ADMIN_PASSCODE to at least 12 characters (see .env.example)" if ENV.fetch("ADMIN_PASSCODE", "").length < 12
run ConsoleApp
