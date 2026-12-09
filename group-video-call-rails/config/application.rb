require_relative "boot"

require "rails"
require "active_model/railtie"
require "action_controller/railtie"
require "action_view/railtie"
require "rails/test_unit/railtie"

Bundler.require(*Rails.groups)

module GroupVideoCall
  class Application < Rails::Application
    config.load_defaults 8.1
    config.autoload_lib(ignore: %w[assets tasks])

    # No database and no credentials file. Rails signs and encrypts the
    # attendee cookie with secret_key_base: SECRET_KEY_BASE when it is set,
    # otherwise one derived from the API key secret, otherwise a random one
    # (people then enter their name again after a restart).
    config.secret_key_base =
      if ENV.fetch("SECRET_KEY_BASE", "").length >= 64
        ENV["SECRET_KEY_BASE"]
      elsif ENV.fetch("PURPLEUME_API_SECRET", "") != ""
        OpenSSL::HMAC.hexdigest("SHA256", ENV["PURPLEUME_API_SECRET"], "group-video-call-rails secret_key_base") * 2
      else
        SecureRandom.hex(64)
      end

    config.generators.system_tests = nil
  end
end
