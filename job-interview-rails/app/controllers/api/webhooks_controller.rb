module Api
  # POST /api/webhooks/purpleume: the recorder joined (participant.joined), and
  # the interview ended (room.finished). Optional: without it everything works
  # except that interviews are not marked finished.
  class WebhooksController < BaseController
    def create
      secret = ENV.fetch("PURPLEUME_WEBHOOK_SECRET", "")
      if secret.empty?
        Rails.logger.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).")
        return render(json: { error: "webhooks are not set up" }, status: :internal_server_error)
      end
      begin
        # The signature covers the exact bytes: verify request.raw_post, not params.
        event = Purpleume::Webhook.verify(request.raw_post, request.headers["Purpleume-Signature"], secret)
      rescue Purpleume::Webhook::SignatureError
        return render(json: { error: "invalid signature" }, status: :bad_request)
      end
      # Deliveries can repeat with the same id: each is applied once.
      return render(json: { note: "duplicate" }) unless interviews.first_delivery?(event.id.to_s)

      interview = interviews.of_room(event.data.dig("room", "name"))
      note = "ignored"
      if interview && event.type == "room.finished"
        # Everyone has left: the interview is over, and no more tokens are
        # given for it. The recorder, if it was there, reports its files.
        finished_at = event.created.is_a?(Integer) ? event.created * 1000 : InterviewStore.now
        interviews.update(interview["id"]) { |i| i.merge("finished_at" => finished_at) }
        note = "finished"
      elsif interview && event.type == "participant.joined" && event.data.dig("participant", "identity") == InterviewsController::RECORDER_IDENTITY
        interviews.update(interview["id"]) do |i|
          i["recording"]["state"] == "starting" ? i.merge("recording" => i["recording"].merge("state" => "recording")) : i
        end
        note = "recorder joined"
      end
      render json: { note: note }
    end
  end
end
