Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = ENV["CI"].present?
  config.public_file_server.headers = { "cache-control" => "public, max-age=3600" }
  config.consider_all_requests_local = true
  # The readings store and the rate limits need a cache that keeps values.
  config.cache_store = :memory_store
  config.action_dispatch.show_exceptions = :rescuable
  # The tests send the CSRF token, as the pages do.
  config.action_controller.allow_forgery_protection = true
  config.active_support.deprecation = :stderr
  config.action_controller.raise_on_missing_callback_actions = true

  # Made-up settings: the secret of the SDK test vectors, which signs nothing
  # anyone accepts, and test-only webhook secrets. No request goes to
  # purpleUMe or Stripe (test/test_helper.rb puts stand-ins in their place).
  config.x.purpleume.api_secret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
  config.x.purpleume.webhook_secret = "whsec_test_purpleume"
  config.x.reading.passcode = "correct horse battery"
  config.x.reading.price_per_minute = "150"
  config.x.reading.cron_secret = ""
  config.x.stripe.secret_key = "sk_test_fake"
  config.x.stripe.webhook_secret = "whsec_test_stripe"
  config.x.stripe.currency = "usd"
  config.x.stripe.api_base = ""
end
