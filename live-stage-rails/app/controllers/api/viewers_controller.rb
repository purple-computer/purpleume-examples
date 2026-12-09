module Api
  # The viewer's routes. The viewer is the cookie, never the body.
  class ViewersController < BaseController
    include ViewerIdentity

    before_action :require_viewer, except: :join

    # Every viewer route counts requests per viewer, and 20 times that per IP
    # address (viewers behind one network share it), per minute.
    { join: 20, token: 30, hand: 20, me: 60, leave_stage: 10 }.each do |action, max|
      rate_limit to: max, within: 1.minute, by: -> { viewer_id(create: true) || request.remote_ip },
                 with: -> { too_many_requests }, only: action, name: "#{action}-id"
      rate_limit to: max * 20, within: 1.minute, with: -> { too_many_requests }, only: action, name: "#{action}-ip"
    end

    # POST /api/join { name }: a viewer starts watching. The server decides
    # the room, the identity and what the token allows.
    def join
      viewer = store.touch(viewer_id(create: true), clean_name(params[:name]))
      render json: { state: viewer["state"], token: stage_room.viewer_token(viewer) }
    end

    # POST /api/token: a new token for where the viewer is now. The page asks
    # when it moves between the audience and the stage, and the SDK
    # (getToken) when it reconnects after the first token's 10 minutes.
    def token
      viewer = store.touch(viewer_id)
      render json: { state: viewer["state"], token: stage_room.viewer_token(viewer) }
    end

    # POST /api/hand { raised }: raises or lowers the viewer's hand.
    def hand
      render json: { state: store.set_hand(viewer_id, params[:raised] == true)["state"] }
    end

    # POST /api/me: where the viewer is now. The page asks every 2 seconds
    # while the hand is up or it is on stage, which also tells the server that
    # the page is still open.
    def me
      render json: { state: store.touch(viewer_id)["state"] }
    end

    # POST /api/leave-stage: a guest steps off the stage by themselves.
    def leave_stage
      stage_room.send_to_audience(viewer_id)
      head :no_content
    end

    private

    # A display name as typed by a viewer: one line, at most 40 characters.
    def clean_name(value)
      return "" unless value.is_a?(String) && value.valid_encoding?

      value.gsub(/[\p{Cc}\p{Cf}]/, "").gsub(/\s+/, " ").strip[0, 40].strip
    end
  end
end
