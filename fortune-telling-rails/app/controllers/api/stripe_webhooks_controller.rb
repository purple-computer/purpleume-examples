# POST /api/webhooks/stripe: events from Stripe. This is the only place where
# a reading becomes paid for; the page Stripe sends the client back to only
# shows the status.
class Api::StripeWebhooksController < ActionController::Base
  skip_forgery_protection

  def create
    secret = Rails.configuration.x.stripe.webhook_secret
    if secret.empty?
      Rails.logger.error("Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).")
      return head :internal_server_error
    end
    # The signature covers the exact bytes, so verify request.raw_post, not params.
    status = Payments.new.handle_webhook(request.raw_post, request.headers["Stripe-Signature"], secret, (Time.now.to_f * 1000).to_i)
    head(status == 200 ? :no_content : status)
  end
end
