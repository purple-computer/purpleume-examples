module Api
  # The JSON endpoints. Answers 500 with what to set while a setting is
  # missing, and keeps answers out of caches.
  class BaseController < ActionController::API
    include ActionController::Cookies

    before_action :require_settings
    after_action { response.headers["Cache-Control"] = "no-store" }

    rescue_from Purpleume::Client::ApiError do |error|
      Rails.logger.error("purpleUMe API: #{error.message}")
      render json: { error: error.code }, status: :bad_gateway
    end

    rescue_from StageStore::Busy do
      render json: { error: "busy, try again" }, status: :service_unavailable
    end

    private

    def api_secret
      ENV.fetch("PURPLEUME_API_SECRET", "")
    end

    def host_passcode
      ENV.fetch("HOST_PASSCODE", "")
    end

    def require_settings
      error = if api_secret.empty? then "Set PURPLEUME_API_SECRET in .env (see .env.example)."
              elsif host_passcode.empty? then "Set HOST_PASSCODE in .env (see .env.example)."
              elsif host_passcode.length < 12 then "HOST_PASSCODE must be at least 12 characters."
              end
      render json: { error: error }, status: :internal_server_error if error
    end

    def store
      @store ||= StageStore.new(Rails.cache)
    end

    def stage_room
      @stage_room ||= Stage.new(api_secret, store)
    end

    def too_many_requests
      render json: { error: "too many requests, slow down" }, status: :too_many_requests
    end
  end
end
