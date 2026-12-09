module Api
  # The JSON endpoints. Answers 500 with what to set while a setting is
  # missing, keeps answers out of caches, and allows 120 requests a minute per
  # IP address.
  class BaseController < ActionController::API
    include ActionController::Cookies

    before_action :require_settings
    after_action { response.headers["Cache-Control"] = "no-store" }
    rate_limit to: 120, within: 1.minute, with: -> { too_many_requests }, name: "api"

    rescue_from BookingStore::Busy do
      render json: { error: "busy, try again" }, status: :service_unavailable
    end

    private

    def api_secret
      ENV.fetch("PURPLEUME_API_SECRET", "")
    end

    def consultant_passcode
      ENV.fetch("CONSULTANT_PASSCODE", "")
    end

    def require_settings
      error = if api_secret.empty? then "Set PURPLEUME_API_SECRET in .env (see .env.example)."
              elsif ENV["STRIPE_SECRET_KEY"].blank? then "Set STRIPE_SECRET_KEY in .env (see .env.example)."
              elsif consultant_passcode.length < 12 then "Set CONSULTANT_PASSCODE to at least 12 characters in .env (see .env.example)."
              end
      render json: { error: error }, status: :internal_server_error if error
    end

    def bookings
      @bookings ||= BookingStore.new(Rails.cache)
    end

    def consultant?
      ConsultantSession.new(consultant_passcode).valid?(cookies[ConsultantSession::COOKIE])
    end

    def too_many_requests
      render json: { error: "too many requests, slow down" }, status: :too_many_requests
    end
  end
end
