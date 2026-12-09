require_relative "boot"

require "rails"
# The frameworks this application uses. No Active Record: nothing is stored
# but the queue, which lives in Rails.cache.
require "action_controller/railtie"
require "action_view/railtie"
require "rails/test_unit/railtie"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

module RandomChat
  class Application < Rails::Application
    config.load_defaults 8.1

    # lib/purpleume: the token, the REST calls and the webhook signature.
    config.autoload_lib(ignore: %w[assets tasks])

    # No sessions and no sign-in: a visitor is a random id in a cookie (see
    # VisitorIdentity), so the application needs no SECRET_KEY_BASE.
    config.session_store :disabled

    # The queue, the bans and the rate limits. Redis shares them between every
    # server process; without REDIS_URL they stay in this one process.
    config.cache_store = if ENV["REDIS_URL"].present?
      [:redis_cache_store, { url: ENV["REDIS_URL"], namespace: "random-chat" }]
    else
      :memory_store
    end
  end
end
