require "active_support/core_ext/integer/time"

Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = true
  config.consider_all_requests_local = false
  config.public_file_server.headers = { "cache-control" => "public, max-age=#{1.year.to_i}" }

  # TRUST_PROXY=1 behind a proxy that ends HTTPS (Render, Railway): the
  # cookies are marked Secure and plain http is redirected. GET /healthz is
  # answered over plain http either way, for the platform's health check.
  if ENV["TRUST_PROXY"] == "1"
    config.assume_ssl = true
    config.force_ssl = true
    config.ssl_options = { redirect: { exclude: ->(request) { request.path == "/healthz" } } }
  end

  config.log_tags = [:request_id]
  config.logger = ActiveSupport::TaggedLogging.logger($stdout)
  config.log_level = ENV.fetch("RAILS_LOG_LEVEL", "info")
  config.silence_healthcheck_path = "/healthz"
  config.active_support.report_deprecations = false

  # The stage, the votes, the attendance and the rate limits live in
  # Rails.cache. With REDIS_URL every server process shares them, and the
  # lock in CacheLock holds across processes. Without it, one process keeps
  # them in memory.
  config.cache_store =
    if ENV["REDIS_URL"].present?
      [:redis_cache_store, { url: ENV["REDIS_URL"], namespace: "webinar-rails" }]
    else
      :memory_store
    end
end
