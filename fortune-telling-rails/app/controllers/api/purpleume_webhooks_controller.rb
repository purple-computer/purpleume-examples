# POST /api/webhooks/purpleume: participant.joined and participant.left from
# purpleUMe. The minutes of a reading are counted from these: without them
# nothing is counted, and every reading is released without a charge.
class Api::PurpleumeWebhooksController < ActionController::Base
  # purpleUMe sends no CSRF token: the signature decides what is trusted.
  skip_forgery_protection

  # Event ids are remembered for a week, so that a repeated delivery is skipped.
  EVENT_KEEP = 7.days

  def create
    secret = Rails.configuration.x.purpleume.webhook_secret
    if secret.empty?
      Rails.logger.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).")
      return head :internal_server_error
    end
    readings = Readings.store

    # purpleume:excerpt start
    begin
      # The signature covers the exact bytes, so verify request.raw_post,
      # not params.
      event = PurpleumeWebhook.event(request.raw_post, request.headers["Purpleume-Signature"], secret)
    rescue PurpleumeWebhook::Invalid => e
      Rails.logger.warn("Rejected a delivery: #{e.message}")
      return head :bad_request
    end
    # Deliveries can repeat: an event id that was handled is skipped.
    return head :no_content if readings.seen?("purpleume:#{event['id']}")

    type = event["type"]
    if %w[participant.joined participant.left].include?(type) && event["created"].is_a?(Integer)
      data = event["data"] || {}
      id = Readings.id_of_room(data.dig("room", "name"))
      identity = data.dig("participant", "identity")
      sid = data.dig("participant", "sid").to_s
      # Only the two identities the server puts in a reading's tokens count.
      if id && !sid.empty? && %w[reader client].include?(identity) && readings.get(id)
        # Each event sets only fields of its own connection (sid), so a left
        # before its joined, or the same event twice, gives the same result.
        duration = type == "participant.left" ? data["durationSeconds"] : nil
        readings.add_presence(id, Billing.presence_update(type, event["created"], sid, identity, duration))
        Rails.logger.info("#{type} reading=#{id} identity=#{identity} sid=#{sid}")
      end
    end
    # Other event types (and types added later) are accepted and ignored.
    # Remembered after it was applied: if applying failed, purpleUMe delivers
    # the event again and it is applied then.
    readings.remember("purpleume:#{event['id']}", EVENT_KEEP)
    # purpleume:excerpt end
    head :no_content
  end
end
