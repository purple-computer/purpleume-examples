module Api
  # The JSON endpoints. Answers 500 with what to set while the API key secret
  # is missing, and keeps answers out of caches.
  class BaseController < ActionController::API
    include ActionController::Cookies
    include VisitorIdentity

    before_action :require_api_secret
    after_action { response.headers["Cache-Control"] = "no-store" }

    rescue_from Purpleume::Client::ApiError do |error|
      Rails.logger.error("purpleUMe API: #{error.message}")
      render json: { error: error.code }, status: :bad_gateway
    end

    private

    def api_secret
      ENV.fetch("PURPLEUME_API_SECRET", "")
    end

    def require_api_secret
      render json: { error: "Set PURPLEUME_API_SECRET in .env (see .env.example)." }, status: :internal_server_error if api_secret.empty?
    end

    def purpleume
      Purpleume::Client.new(api_secret)
    end

    def matchmaker
      Matchmaker.new(Rails.cache)
    end

    def too_many_requests
      render json: { error: "too many requests, slow down" }, status: :too_many_requests
    end
  end
end
