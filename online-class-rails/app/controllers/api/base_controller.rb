module Api
  # The JSON endpoints. Answers 500 with what to set while a setting is
  # missing, keeps answers out of caches, and allows 120 requests a minute per
  # IP address.
  class BaseController < ActionController::API
    include ActionController::Cookies

    before_action :require_settings
    after_action { response.headers["Cache-Control"] = "no-store" }
    rate_limit to: 120, within: 1.minute, with: -> { too_many_requests }, name: "api"

    rescue_from Purpleume::Client::ApiError do |error|
      Rails.logger.error("purpleUMe API: #{error.message}")
      render json: { error: error.code }, status: :bad_gateway
    end

    private

    def api_secret
      ENV.fetch("PURPLEUME_API_SECRET", "")
    end

    def teacher_passcode
      ENV.fetch("TEACHER_PASSCODE", "")
    end

    def require_settings
      if api_secret.empty?
        render json: { error: "Set PURPLEUME_API_SECRET in .env (see .env.example)." }, status: :internal_server_error
      elsif teacher_passcode.length < 8
        render json: { error: "Set TEACHER_PASSCODE to at least 8 characters in .env (see .env.example)." }, status: :internal_server_error
      end
    end

    def purpleume
      Purpleume::Client.new(api_secret)
    end

    def too_many_requests
      render json: { error: "too many requests, slow down" }, status: :too_many_requests
    end
  end
end
