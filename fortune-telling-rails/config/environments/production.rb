require "active_support/core_ext/integer/time"

Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = true
  config.consider_all_requests_local = false
  config.action_controller.perform_caching = true
  config.public_file_server.headers = { "cache-control" => "public, max-age=#{1.year.to_i}" }

  # Behind the HTTPS proxy of Render or Railway (FORCE_SSL=1 in render.yaml
  # and railway.json): secure cookies and HSTS. /healthz stays plain HTTP for
  # the platform's health check.
  if ENV["FORCE_SSL"] == "1"
    config.assume_ssl = true
    config.force_ssl = true
    config.ssl_options = { redirect: { exclude: ->(request) { request.path == "/healthz" } } }
  end

  config.log_tags = [:request_id]
  config.logger = ActiveSupport::TaggedLogging.logger(STDOUT)
  config.log_level = ENV.fetch("RAILS_LOG_LEVEL", "info")
  config.silence_healthcheck_path = "/healthz"
  config.active_support.report_deprecations = false

  # Readings, their locks and the request limits live in the cache. Redis
  # shares them between processes and keeps them across deploys.
  config.cache_store = ENV["REDIS_URL"].present? ? [:redis_cache_store, { url: ENV["REDIS_URL"] }] : :memory_store
end
