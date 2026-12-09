# Stripe: a hold on the client's card before the reading, and a charge for
# the minutes after it.
class Payments
  # The Checkout Session expires after 30 minutes, the shortest Stripe allows.
  CHECKOUT_EXPIRES = 30 * 60
  # Stripe event ids are remembered for a week, so that a repeated delivery is skipped.
  EVENT_KEEP = 7.days

  def initialize(readings = Readings.store)
    @readings = readings
  end

  def self.currency = Rails.configuration.x.stripe.currency

  # The options of every request to Stripe: the secret key, and an
  # idempotency key. (STRIPE_API_BASE, for a stand-in, is set in
  # config/initializers/stripe.rb.)
  def request_options(extra = {})
    key = Rails.configuration.x.stripe.secret_key
    raise MissingSetting, "Set STRIPE_SECRET_KEY (see .env.example)." if key.empty?

    { api_key: key, **extra }
  end

  # A Checkout Session that puts a hold on the client's card for the most the
  # reading can cost (its minutes times the price), without charging it yet
  # (capture_method: manual). After the reading the server charges only the
  # minutes that were used, and releases the rest.
  def create_checkout(reading, origin, now)
    session = Stripe::Checkout::Session.create({
      mode: "payment",
      # Cards only: a hold on a card is in place when Checkout finishes.
      payment_method_types: ["card"],
      line_items: [{
        quantity: reading[:max_minutes],
        price_data: {
          currency: reading[:currency],
          unit_amount: reading[:price_per_minute],
          product_data: { name: "Video reading, per minute (only the minutes used are charged)" }
        }
      }],
      payment_intent_data: {
        capture_method: "manual",
        # Comes back in the webhook, with the PaymentIntent.
        metadata: { readingId: reading[:id] }
      },
      client_reference_id: reading[:id],
      metadata: { readingId: reading[:id] },
      expires_at: now / 1000 + CHECKOUT_EXPIRES,
      success_url: "#{origin}/reading/#{reading[:id]}",
      cancel_url: "#{origin}/reading/#{reading[:id]}"
      # Asking twice for the same reading gives the same session.
    }, request_options(idempotency_key: "checkout-#{reading[:id]}"))
    raise "Stripe returned a Checkout Session without a URL" if session.url.to_s.empty?

    { id: session.id, url: session.url }
  end

  # Charges the minutes of an ended reading, or releases the hold when there
  # is nothing to charge. The idempotency key makes a retry after a network
  # error safe: Stripe answers it with the first result.
  def settle(reading, amount)
    intent = reading[:payment_intent_id] or raise "reading #{reading[:id]} has no PaymentIntent"
    if amount.positive?
      Stripe::PaymentIntent.capture(intent, { amount_to_capture: amount }, request_options(idempotency_key: "capture-#{reading[:id]}"))
      "charged"
    else
      Stripe::PaymentIntent.cancel(intent, {}, request_options(idempotency_key: "cancel-#{reading[:id]}"))
      "released"
    end
  end

  # Verifies a Stripe webhook delivery on the exact bytes of its body and
  # applies it. Returns the HTTP status to answer with.
  #
  # Only a verified payment_intent.amount_capturable_updated for the
  # reading's own hold, of the full amount in the reading's currency, makes a
  # reading authorized. checkout.session.expired marks an unpaid reading
  # expired. A repeated event id is skipped; other types are accepted and ignored.
  def handle_webhook(raw_body, signature, secret, now)
    begin
      # Verifying needs the webhook secret only, not the API key.
      event = Stripe::Webhook.construct_event(raw_body, signature.to_s, secret)
    rescue Stripe::SignatureVerificationError, JSON::ParserError
      return 400
    end

    key = "stripe:#{event.id}"
    return 200 if @readings.seen?(key)

    note = apply(event, now)
    # Remembered after it was applied: if applying failed, Stripe delivers
    # the event again and it is applied then.
    @readings.remember(key, EVENT_KEEP)
    Rails.logger.info("stripe webhook #{event.type} #{event.id}: #{note}")
    200
  end

  private

  def apply(event, now)
    object = event.data.object
    case event.type
    when "payment_intent.amount_capturable_updated"
      id = object.metadata["readingId"]
      reading = Readings.id?(id) ? @readings.get(id) : nil
      return "missing" if reading.nil?

      if object.status != "requires_capture" || object.currency != reading[:currency] ||
         object.amount_capturable < reading[:max_minutes] * reading[:price_per_minute]
        Rails.logger.error("hold does not match the reading #{reading[:id]} (#{object.id})")
        return "not_authorized"
      end
      @readings.authorize(reading[:id], object.id, now)
    when "checkout.session.expired"
      id = object.metadata["readingId"]
      return "ignored" unless Readings.id?(id)

      @readings.expire(id, object.id)
      "expired"
    else
      "ignored"
    end
  end
end
