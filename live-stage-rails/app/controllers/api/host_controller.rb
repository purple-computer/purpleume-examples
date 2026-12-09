module Api
  # The host's routes. Every one but sign-in and sign-out needs the host's cookie.
  class HostController < BaseController
    before_action :require_host, except: %i[sign_in sign_out]

    # Ten passcode attempts per IP address in ten minutes, so it cannot be guessed quickly.
    rate_limit to: 10, within: 10.minutes, only: :sign_in, name: "sign-in",
               with: -> { render json: { error: "too many attempts, wait 10 minutes" }, status: :too_many_requests }
    # The host's routes count for the host as a whole.
    { token: 30, whip: 10, stage: 120, bring: 60, send_back: 60 }.each do |action, max|
      rate_limit to: max, within: 1.minute, by: -> { "host" }, with: -> { too_many_requests }, only: action, name: "host-#{action}"
    end

    # POST /api/host/sign-in { passcode }
    def sign_in
      value = host_session.sign_in(params[:passcode])
      return render(json: { error: "wrong passcode" }, status: :unauthorized) unless value

      cookies[HostSession::COOKIE] = { value: value, expires: HostSession::DURATION, httponly: true, same_site: :strict, secure: request.ssl? }
      head :no_content
    end

    # POST /api/host/sign-out
    def sign_out
      cookies.delete(HostSession::COOKIE, httponly: true, same_site: :strict)
      head :no_content
    end

    # POST /api/host/token: the host's token for the browser.
    def token
      render json: { token: stage_room.host_token }
    end

    # POST /api/host/whip: the settings for OBS over WHIP.
    def whip
      render json: { server: Stage::WHIP_SERVER, token: stage_room.whip_token, hours: Stage::WHIP_HOURS }
    end

    # POST /api/host/stage: raised hands and the guests on stage. The host's page asks every 2 seconds.
    def stage
      list = store.list
      # Only what the host's page shows.
      show = ->(v) { { id: v["id"], name: v["name"], identity: v["stage_identity"].presence }.compact }
      render json: { hands: list[:hands].map(&show), stage: list[:stage].map(&show) }
    end

    # POST /api/host/bring { viewer }: brings a viewer whose hand is up on
    # stage. Their page notices within 2 seconds, asks /api/token for a token
    # that can publish, and joins again with it.
    def bring
      id = params[:viewer]
      return render(json: { error: "viewer is required" }, status: :bad_request) unless ViewerIdentity.viewer_id?(id)

      case store.bring(id, StageStore.new_stage_identity(id))
      when :full then render json: { error: "the stage is full" }, status: :conflict
      when :not_raised then render json: { error: "that hand is no longer up" }, status: :conflict
      else head :no_content
      end
    end

    # POST /api/host/send-back { viewer }: the guest goes back to the audience.
    def send_back
      id = params[:viewer]
      return render(json: { error: "viewer is required" }, status: :bad_request) unless ViewerIdentity.viewer_id?(id)

      stage_room.send_to_audience(id)
      head :no_content
    end

    private

    def host_session
      HostSession.new(api_secret, host_passcode)
    end

    def require_host
      render json: { error: "sign in as the host" }, status: :unauthorized unless host_session.valid?(cookies[HostSession::COOKIE])
    end
  end
end
