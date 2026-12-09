module Api
  # POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
  # flagged video is still blurred or blocked by purpleUMe, and people can
  # still report each other.
  class WebhooksController < BaseController
    def create
      secret = ENV.fetch("PURPLEUME_WEBHOOK_SECRET", "")
      if secret.empty?
        Rails.logger.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).")
        return head :internal_server_error
      end

      # purpleume:excerpt start
      begin
        # The signature covers the exact bytes, so verify request.raw_post,
        # not params.
        event = Purpleume::Webhook.verify(request.raw_post, request.headers["Purpleume-Signature"], secret)
      rescue Purpleume::Webhook::SignatureError
        return head :bad_request
      end

      # A delivery can arrive twice. Removing and banning twice does no harm,
      # so this handler does not keep track of event.id.
      data = event.data
      case event.type
      when "moderation.flagged"
        room = data.dig("room", "name")
        identity = data.dig("participant", "identity")
        if room.is_a?(String) && room.present? && identity.is_a?(String) && identity.present?
          # This example's rule: whoever is flagged leaves the call and is kept
          # out of matching for a day. Change it to suit your service.
          Removal.new(matchmaker, purpleume).remove_and_ban(room, identity, matchmaker.call(identity)&.fetch("ip", "").to_s)
          Rails.logger.info("#{event.type} room=#{room} identity=#{identity} category=#{data["category"]} action=#{data["action"]}")
        end
      when "moderation.paused", "moderation.resumed"
        # The account's moderation stopped (the Free plan's monthly limit, or
        # a sign-up under review) or runs again. Meanwhile video is not checked:
        # see "Before you go live" in the README.
        Rails.logger.info("#{event.type} room=#{data.dig("room", "name")} reason=#{data["reason"]}")
      end
      # purpleume:excerpt end
      # Other event types (and types added later) are accepted and ignored.
      head :no_content
    end
  end
end
