Rails.application.configure do
  config.enable_reloading = true
  config.eager_load = false
  config.consider_all_requests_local = true
  config.action_controller.perform_caching = false
  # The calls live in Rails.cache: in memory here, so one `bin/rails server` process.
  config.cache_store = ENV["REDIS_URL"].present? ? [:redis_cache_store, { url: ENV["REDIS_URL"], namespace: "support-widget-rails" }] : :memory_store
  config.active_support.deprecation = :log
  config.assets.quiet = true
  config.action_controller.raise_on_missing_callback_actions = true
end
