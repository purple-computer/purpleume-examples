# frozen_string_literal: true

# POST /rooms/:room_id/token: a connection token for the signed-in user.
class TokensController < ApplicationController
  before_action :require_settings, :require_user

  def create
    room = params[:room_id].to_s
    unless PurpleumeToken::ROOM_RE.match?(room)
      return render_error(:bad_request, "room: 1 to 128 characters of A-Z a-z 0-9 _ . : -")
    end
    return render_error(:forbidden, "you may not enter this room") unless RoomPolicy.new(current_user, room).join?

    token = ConnectionToken.issue(user: current_user, room:)
    Rails.logger.info("token #{current_user.id} #{current_user.role} #{room}")
    response.headers["Cache-Control"] = "no-store"
    render json: { token:, room:, identity: current_user.id, role: current_user.role }
  rescue PurpleumeApi::Error => e
    # Only in PURPLEUME_TOKEN_MODE=api. The code says why (unauthorized, plan_resolution_limit, ...).
    Rails.logger.error("POST /v1/tokens failed: #{e.status} #{e.code}")
    render_error :bad_gateway, "purpleUMe refused the token: #{e.code}"
  end
end
