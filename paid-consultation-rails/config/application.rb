require_relative "boot"

require "rails"
# The frameworks this application uses. No Active Record: slots and bookings
# live in Rails.cache.
require "action_controller/railtie"
require "action_view/railtie"
require "rails/test_unit/railtie"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

module PaidConsultation
  class Application < Rails::Application
    config.load_defaults 8.1

    # lib/purpleume: the token and the REST call.
    config.autoload_lib(ignore: %w[assets tasks])

    # No Rails sessions: the client is a random id in a cookie, and the
    # consultant a cookie signed with CONSULTANT_PASSCODE (ConsultantSession),
    # so no SECRET_KEY_BASE is needed.
    config.session_store :disabled

    # Slots, bookings, Stripe event ids and the rate limits. Redis shares them
    # between every server process; without REDIS_URL they stay in this one process.
    config.cache_store = if ENV["REDIS_URL"].present?
      [:redis_cache_store, { url: ENV["REDIS_URL"], namespace: "paid-consultation-rails" }]
    else
      :memory_store
    end
  end
end
