module Api
  # POST /api/webhooks/stripe: events from Stripe. This is the only place where
  # a booking becomes paid; the page Stripe sends the client back to only
  # shows the status. Outside BaseController: no rate limit, and no settings
  # check, since verifying needs only the webhook's signing secret.
  class StripeWebhooksController < ActionController::API

    def create
      secret = ENV.fetch("STRIPE_WEBHOOK_SECRET", "")
      if secret.empty?
        Rails.logger.error("Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).")
        return head :internal_server_error
      end

      # The signature covers the exact bytes, so verify request.raw_post, not params.
      status = Payments.new(BookingStore.new(Rails.cache)).handle_webhook(request.raw_post, request.headers["Stripe-Signature"], secret, Rules.now)
      head(status == 200 ? :no_content : status)
    end
  end
end
