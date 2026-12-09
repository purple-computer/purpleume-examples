module Api
  # A stand-in for your sign-in: a name and the shared INTERVIEWER_PASSCODE
  # give a signed cookie with an identity made here. Candidates never sign in;
  # they use the link they are sent.
  class SessionsController < BaseController
    # Ten tries of the passcode per address in ten minutes, so it cannot be guessed.
    rate_limit to: 10, within: 10.minutes, only: :create, name: "sign-in",
      with: -> { render json: { error: "too many tries, wait a few minutes" }, status: :too_many_requests }

    # POST /api/session { name, passcode }
    def create
      passcode = ENV.fetch("INTERVIEWER_PASSCODE", "")
      if passcode.length < 12
        Rails.logger.error("Set INTERVIEWER_PASSCODE (12 or more characters) in .env (see .env.example).")
        return render(json: { error: "Set INTERVIEWER_PASSCODE (12 or more characters) in .env (see .env.example)." }, status: :internal_server_error)
      end
      name = InterviewStore.clean_text(params[:name], 60)
      return render(json: { error: "name: 1 to 60 characters" }, status: :bad_request) unless name
      unless params[:passcode].is_a?(String) && keys.same?(params[:passcode], passcode)
        return render(json: { error: "wrong passcode" }, status: :forbidden)
      end

      cookies[Keys::COOKIE] = {
        value: keys.session_value("interviewer-#{SecureRandom.uuid}", name),
        expires: Keys::SESSION, httponly: true, same_site: :lax, secure: request.ssl?
      }
      render json: { name: name }
    end

    # GET /api/session: who is signed in.
    def show
      return render(json: { error: "sign in first" }, status: :unauthorized) unless interviewer

      render json: interviewer
    end

    # DELETE /api/session
    def destroy
      cookies.delete(Keys::COOKIE, same_site: :lax)
      render json: { ok: true }
    end
  end
end
