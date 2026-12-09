# POST /webhooks/purpleume: participant.joined and participant.left, for the
# attendance report. Optional: the webinar works without it.
class PurpleumeWebhooksController < ActionController::Base
  # purpleUMe sends no CSRF token: the signature is what is checked.
  skip_forgery_protection

  rescue_from(CacheLock::Busy) { head :internal_server_error } # purpleUMe delivers it again

  def create
    secret = Purpleume.webhook_secret
    if secret.empty?
      logger.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).")
      return head :internal_server_error
    end

    begin
      # The signature covers the exact bytes, so verify the raw body, not params.
      PurpleumeWebhook.verify(request.raw_post, request.headers["Purpleume-Signature"], secret)
      event = JSON.parse(request.raw_post)
    rescue PurpleumeWebhook::Invalid, JSON::ParserError => e
      logger.warn("Rejected a delivery: #{e.message}")
      return head :bad_request
    end

    data = event["data"].is_a?(Hash) ? event["data"] : {}
    identity = data.dig("participant", "identity")
    if %w[participant.joined participant.left].include?(event["type"]) &&
       data.dig("room", "name") == Purpleume.room && identity.is_a?(String)
      # A delivery can arrive twice: each event id is applied once.
      Attendance.new.record(event["id"].to_s, event["type"] == "participant.joined" ? "joined" : "left",
                            identity, data.dig("participant", "name").to_s, (event["created"] || Time.now.to_i).to_i)
    end
    # Other rooms and event types, and types added later, are accepted and ignored.
    head :no_content
  end
end
