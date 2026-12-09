require_relative "boot"

require "rails"
# The frameworks this application uses. No Active Record: raised hands and
# the stage live in Rails.cache.
require "action_controller/railtie"
require "action_view/railtie"
require "rails/test_unit/railtie"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

module LiveStage
  class Application < Rails::Application
    config.load_defaults 8.1

    # lib/purpleume: the token, the REST calls and the webhook signature.
    config.autoload_lib(ignore: %w[assets tasks])

    # No Rails sessions: a viewer is a random id in a cookie (ViewerIdentity),
    # and the host's cookie is signed with a key derived from the API key
    # secret and the passcode (HostSession), so no SECRET_KEY_BASE is needed.
    config.session_store :disabled

    # Raised hands, the stage and the rate limits. Redis shares them between
    # every server process; without REDIS_URL they stay in this one process.
    config.cache_store = if ENV["REDIS_URL"].present?
      [:redis_cache_store, { url: ENV["REDIS_URL"], namespace: "live-stage-rails" }]
    else
      :memory_store
    end
  end
end
