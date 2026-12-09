# POST /webhooks/purpleume: events from purpleUMe. Optional: without it
# flagged video is still blurred or hidden by purpleUMe, and people can still
# report each other.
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

    # A delivery can arrive more than once, with the same event id.
    return head :no_content unless Purpleume.calls.once(event["id"].to_s)

    begin
      handle(event)
    rescue StandardError => e
      # Answering 500 makes purpleUMe deliver it again: let that one through.
      Purpleume.calls.forget(event["id"].to_s)
      logger.error("#{event["type"]} #{event["id"]}: #{e.message}")
      return head :internal_server_error
    end
    head :no_content
  end

  private

  def handle(event)
    data = event["data"] || {}
    case event["type"]
    when "moderation.flagged"
      room = data.dig("room", "name")
      identity = data.dig("participant", "identity")
      call = room.present? && Purpleume.calls.get(room)
      return unless call && identity.present?

      # This example's rule: flagged video ends the call. The flagged person
      # is removed and cannot come back into the room; then the room is
      # closed for the other person. Change it to suit your service.
      begin
        ignore_not_found { Purpleume.api.remove_participant(call.id, identity, ban: true) }
        ignore_not_found { Purpleume.api.close_room(call.id) }
      ensure
        Purpleume.calls.finish(call.id, "moderation", nil)
      end
      logger.info("moderation.flagged call=#{call.id} identity=#{identity} category=#{data["category"]} action=#{data["action"]}")
    when "moderation.paused", "moderation.resumed"
      # The account's moderation stopped (the Free plan's monthly limit, or a
      # sign-up under review) or runs again. Meanwhile video is not checked:
      # see "Before you go live" in the README.
      logger.info("#{event["type"]} call=#{data.dig("room", "name")} reason=#{data["reason"]}")
    end
    # Other event types (and types added later) are accepted and ignored.
  end

  # not_found: they had already left, or the room had already ended.
  def ignore_not_found
    yield
  rescue PurpleumeApi::Error => e
    raise unless e.code == "not_found"
  end
end
