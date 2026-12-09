module Api
  class MatchesController < BaseController
    # At most 90 a minute per visitor, and four times that per IP address,
    # so one client cannot drain the queue.
    rate_limit to: 90, within: 1.minute, by: -> { visitor(create: true) || request.remote_ip }, with: -> { too_many_requests }, only: :create, name: "match-id"
    rate_limit to: 360, within: 1.minute, by: -> { request.remote_ip }, with: -> { too_many_requests }, only: :create, name: "match-ip"

    # POST /api/match: pairs the visitor with someone, or keeps them waiting.
    # The page calls it about once a second while it waits. When a match is
    # made, the answer carries a token for the new room; the browser never
    # picks the room.
    def create
      id = visitor(create: true)
      result = matchmaker.match(id, visitor_ip)
      case result[:status]
      when :banned then render json: { status: "banned" }, status: :forbidden
      when :waiting then render json: { status: "waiting" }
      else render json: { status: "matched", token: CallToken.mint(api_secret, room: result[:room], identity: id) }
      end
    rescue Matchmaker::Busy
      render json: { error: "busy, try again" }, status: :service_unavailable
    end

    # POST /api/leave: out of the queue and out of the current match, before
    # looking for the next person or stopping.
    def destroy
      matchmaker.leave(visitor) if visitor
      head :no_content
    rescue Matchmaker::Busy
      # Their ticket expires 15 seconds after they stop asking anyway.
      head :no_content
    end
  end
end
