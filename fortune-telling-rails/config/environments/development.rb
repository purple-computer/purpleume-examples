require "active_support/core_ext/integer/time"

Rails.application.configure do
  config.enable_reloading = true
  config.eager_load = false
  config.consider_all_requests_local = true
  config.server_timing = true
  config.action_controller.perform_caching = false
  # Readings live in the cache: in memory on your computer (one process), in
  # Redis when REDIS_URL is set.
  config.cache_store = ENV["REDIS_URL"].present? ? [:redis_cache_store, { url: ENV["REDIS_URL"] }] : :memory_store
  config.active_support.deprecation = :log
  config.assets.quiet = true
  config.action_controller.raise_on_missing_callback_actions = true
end
