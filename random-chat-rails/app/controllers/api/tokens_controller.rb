module Api
  class TokensController < BaseController
    rate_limit to: 30, within: 1.minute, by: -> { visitor || request.remote_ip }, with: -> { too_many_requests }

    # POST /api/token: a new token for the room of the visitor's current match.
    # The SDK asks for it (getToken) when it has to reconnect after the first
    # token's 10 minutes are over.
    def create
      call = visitor && matchmaker.call(visitor)
      return render(json: { error: "no match" }, status: :not_found) unless call

      render json: { token: CallToken.mint(api_secret, room: call["room"], identity: visitor) }
    end
  end
end
