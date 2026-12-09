module Api
  # The JSON endpoints. Answers 500 with what to set while the API key secret
  # is missing, keeps answers out of caches, and allows 120 requests a minute
  # per IP address.
  #
  # No Rails sessions or CSRF tokens: an interviewer is a signed cookie
  # (SameSite=Lax, so other sites cannot post with it), the candidate the key
  # of their link, the recorder its Bearer secret, and purpleUMe the signature
  # of its webhook.
  class BaseController < ActionController::API
    include InterviewerSession

    before_action :require_settings
    after_action { response.headers["Cache-Control"] = "no-store" }
    rate_limit to: 120, within: 1.minute, with: -> { too_many_requests }, name: "api"

    rescue_from InterviewStore::Busy do
      render json: { error: "busy, try again" }, status: :service_unavailable
    end

    private

    def api_secret
      ENV.fetch("PURPLEUME_API_SECRET", "")
    end

    def require_settings
      render json: { error: "Set PURPLEUME_API_SECRET in .env (see .env.example)." }, status: :internal_server_error if api_secret.empty?
    end

    def require_interviewer
      render json: { error: "sign in first" }, status: :unauthorized unless interviewer
    end

    def interviews
      @interviews ||= InterviewStore.new(Rails.cache)
    end

    def no_such_interview
      render json: { error: "no such interview" }, status: :not_found
    end

    def too_many_requests
      render json: { error: "too many requests, slow down" }, status: :too_many_requests
    end
  end
end
