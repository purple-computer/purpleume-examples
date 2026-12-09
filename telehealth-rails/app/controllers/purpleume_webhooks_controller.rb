# POST /webhooks/purpleume: room.started and room.finished, to show when each
# visit's call really began and ended. Optional: the visits work without it.
class PurpleumeWebhooksController < ActionController::Base
  # purpleUMe sends no CSRF token: the signature is what is checked.
  skip_forgery_protection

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

    visits = Visits.new
    # A delivery can arrive twice: each event id is applied once.
    return head :no_content unless visits.once(event["id"].to_s)

    room = event.dig("data", "room", "name")
    if room.is_a?(String) && %w[room.started room.finished].include?(event["type"])
      at = (event["created"] || Time.now.to_i).to_i * 1000
      visits.record_room(room, event["type"] == "room.started" ? :started : :finished, at)
      logger.info("#{event["type"]} room=#{room}")
    end
    # Other event types (and types added later) are accepted and ignored.
    head :no_content
  rescue Visits::Busy
    # Answering 500 makes purpleUMe deliver it again.
    visits&.forget(event["id"].to_s)
    head :internal_server_error
  end
end
