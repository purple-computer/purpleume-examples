require_relative "boot"

require "rails"
# The frameworks this application uses. No Active Record: the classes, the
# sessions and who may speak live in Rails.cache.
require "action_controller/railtie"
require "action_view/railtie"
require "rails/test_unit/railtie"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

module OnlineClass
  class Application < Rails::Application
    config.load_defaults 8.1

    # lib/purpleume: the token, the REST calls and the webhook signature.
    config.autoload_lib(ignore: %w[assets tasks])

    # No Rails sessions: a visitor is a random id in a cookie, and what it
    # stands for stays in Rails.cache (see ClassStore).
    config.session_store :disabled

    # The classes, the sessions and the rate limits. Redis shares them between
    # every server process; without REDIS_URL they stay in this one process.
    config.cache_store = if ENV["REDIS_URL"].present?
      [:redis_cache_store, { url: ENV["REDIS_URL"], namespace: "online-class-rails" }]
    else
      :memory_store
    end
  end
end
