require_relative "boot"

require "rails"
require "active_model/railtie"
require "action_controller/railtie"
require "action_view/railtie"
require "rails/test_unit/railtie"

Bundler.require(*Rails.groups)

module FortuneTelling
  class Application < Rails::Application
    config.load_defaults 8.1
    config.autoload_lib(ignore: %w[assets tasks])

    # Signs the session cookie (the reader's sign-in) and the client's cookie.
    # SECRET_KEY_BASE when it is set; otherwise derived from the API key
    # secret, so that the cookies survive a restart; otherwise random.
    config.secret_key_base =
      if ENV.fetch("SECRET_KEY_BASE", "").length >= 64
        ENV["SECRET_KEY_BASE"]
      elsif ENV.fetch("PURPLEUME_API_SECRET", "") != ""
        OpenSSL::HMAC.hexdigest("SHA256", ENV["PURPLEUME_API_SECRET"], "fortune-telling-rails secret_key_base") * 2
      else
        SecureRandom.hex(64)
      end

    # Everything the app reads from the environment, in one place.
    config.x.purpleume.api_secret = ENV.fetch("PURPLEUME_API_SECRET", "")
    config.x.purpleume.webhook_secret = ENV.fetch("PURPLEUME_WEBHOOK_SECRET", "")
    config.x.reading.passcode = ENV.fetch("CONSULTANT_PASSCODE", "")
    config.x.reading.price_per_minute = ENV.fetch("PRICE_PER_MINUTE", "")
    config.x.reading.cron_secret = ENV.fetch("CRON_SECRET", "")
    config.x.stripe.secret_key = ENV.fetch("STRIPE_SECRET_KEY", "")
    config.x.stripe.webhook_secret = ENV.fetch("STRIPE_WEBHOOK_SECRET", "")
    config.x.stripe.currency = ENV.fetch("CURRENCY", "").then { |c| c.empty? ? "usd" : c.downcase }
    # For tests against a stand-in for Stripe only.
    config.x.stripe.api_base = ENV.fetch("STRIPE_API_BASE", "")
  end
end
