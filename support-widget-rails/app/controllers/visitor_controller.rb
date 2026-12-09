# The widget's routes, called from your customers' sites. The visitor has no
# account: the widget holds a ticket id and a random key.
#
# Only the sites in ALLOWED_ORIGINS and this server's own pages may call
# them. Every request from a page carries its Origin, which the page cannot
# change; the answer carries CORS headers for that origin only.
class VisitorController < ApplicationController
  # Other sites cannot have this app's CSRF token; the origin check and the
  # widget's key stand in for it, and no cookie is used.
  skip_forgery_protection
  before_action :require_allowed_origin
  after_action :cors_headers

  # One address cannot fill the queue (Rails 8's rate limiter, in Rails.cache).
  rate_limit to: 5, within: 10.minutes, only: :join_queue,
             with: -> { render json: { error: "too many requests, slow down" }, status: :too_many_requests }

  # OPTIONS /api/visitor/*: the browser's preflight for a JSON POST.
  def preflight
    response.headers["Access-Control-Allow-Methods"] = "POST"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Max-Age"] = "600"
    head :no_content
  end

  # POST /api/visitor/call {"name", "page"}: into the queue.
  def join_queue
    created = tickets.create(name: clean(params[:name], 40).presence || "Visitor", page: page_of(params[:page]), origin:)
    return render(json: { error: "every agent is busy, try again in a few minutes" }, status: :service_unavailable) unless created

    ticket, key = created
    logger.info("visitor waiting room=#{Tickets.room_of(ticket["id"])} site=#{origin}")
    render json: { ticket: ticket["id"], key: }
  end

  # POST /api/visitor/wait {"ticket", "key"}: the widget asks every two
  # seconds. Once an agent has answered, the answer carries the visitor's
  # token; the SDK asks here again (getToken) when it reconnects.
  def wait
    t = tickets.for_visitor(params[:ticket], params[:key])
    return render(json: { status: "ended" }, status: t ? :ok : :not_found) if t.nil? || t["state"] == "ended"

    if t["state"] == "waiting"
      position = tickets.waiting.index { |w| w["id"] == t["id"] }
      return render json: { status: "waiting", position: (position || 0) + 1 }
    end

    render json: {
      status: "accepted",
      token: CallTokens.mint(t, identity: "visitor-#{t["id"]}", name: t["name"], agent: false),
      agentName: t["agent_name"]
    }
  end

  # POST /api/visitor/end {"ticket", "key"}: out of the queue, or hang up.
  def finish
    t = tickets.for_visitor(params[:ticket], params[:key])
    end_call(t["id"]) if t
    render json: { status: "ended" }
  end

  private

  def origin = request.headers["Origin"].to_s

  def require_allowed_origin
    return if origin.present? && (origin == request.base_url || Purpleume.allowed_origins.include?(origin))

    render json: { error: "this site may not use the widget" }, status: :forbidden
  end

  def cors_headers
    return unless response.status != 403 && origin != request.base_url

    response.headers["Access-Control-Allow-Origin"] = origin
    response.headers["Vary"] = "Origin"
  end

  # The page the visitor was on, when it is an http(s) URL of the calling site.
  def page_of(value)
    uri = URI.parse(value.to_s)
    return "" unless %w[http https].include?(uri.scheme) && uri.host

    default = uri.port == (uri.scheme == "https" ? 443 : 80)
    "#{uri.scheme}://#{uri.host}#{":#{uri.port}" unless default}" == origin ? clean(value, 300) : ""
  rescue URI::InvalidURIError
    ""
  end
end
