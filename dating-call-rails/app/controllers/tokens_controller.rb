# POST /api/token {"id": "..."}: a connection token for the room of a call.
# The SDK asks again (getToken) when it has to reconnect.
class TokensController < ApplicationController
  include SignedIn

  limit_per_user to: 30, within: 1.minute

  def create
    id = CallsController.call_id(params[:id])
    call = id && Purpleume.calls.get(id)
    return render json: { error: "no such call" }, status: :not_found unless call&.has?(current_user)

    token = CallTokens.for_call(call, current_user)
    return render json: { error: "the call is #{call.state}" }, status: :conflict unless token

    response.headers["Cache-Control"] = "no-store"
    render json: { token: token }
  end
end
