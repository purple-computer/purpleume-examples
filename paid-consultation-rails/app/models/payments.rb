# Stripe Checkout and the Stripe webhook: the only place where a booking becomes paid.
class Payments
  # Creates a Checkout Session: Stripe's API by default. The tests put a stand-in here.
  def self.default_create_session = ->(params, opts) { Stripe::Checkout::Session.create(params, opts) }
  class_attribute :create_session, default: default_create_session

  def self.currency
    ENV["CURRENCY"].presence&.downcase || "usd"
  end

  def initialize(bookings)
    @bookings = bookings
  end

  # A Checkout Session for one booking: { id:, url: }. The booking id goes in
  # the metadata and comes back in the webhook. The page Stripe sends the
  # client back to only shows the status: it does not confirm anything.
  def create_checkout(booking, origin, now)
    minutes = (booking["end"] - booking["start"]) / 60_000
    session = create_session.call({
      mode: "payment",
      # Cards only: the payment is complete when Checkout finishes. Methods
      # that settle later would also need checkout.session.async_payment_succeeded.
      payment_method_types: ["card"],
      line_items: [{
        quantity: 1,
        price_data: { currency: self.class.currency, unit_amount: booking["price"], product_data: { name: "Video consultation, #{minutes} minutes" } }
      }],
      client_reference_id: booking["id"],
      metadata: { bookingId: booking["id"] },
      # The slot is held a little longer than this (Rules::HOLD_MS).
      expires_at: now / 1000 + Rules::CHECKOUT_EXPIRES_SECONDS,
      success_url: "#{origin}/booking/#{booking["id"]}",
      cancel_url: "#{origin}/booking/#{booking["id"]}"
    }, {
      # Asking twice for the same booking gives the same session.
      idempotency_key: "checkout-#{booking["id"]}"
    })
    raise "Stripe returned a Checkout Session without a URL" if session.url.blank?

    { id: session.id, url: session.url }
  end

  # Verifies a Stripe webhook delivery on the exact bytes of its body and
  # applies it. Only a verified checkout.session.completed with payment_status
  # paid makes a booking paid; checkout.session.expired frees the slot; a
  # repeated event id is skipped; other event types are accepted and ignored.
  # Returns the HTTP status to answer with.
  def handle_webhook(raw_body, signature, secret, now)
    begin
      # Verifying needs the webhook secret only, not the API key.
      event = Stripe::Webhook.construct_event(raw_body, signature.to_s, secret)
    rescue Stripe::SignatureVerificationError, JSON::ParserError
      return 400
    end
    return 200 unless @bookings.first_time?(event.id)

    begin
      note = apply(event, now)
    rescue StandardError
      # Not applied: forget the id, so that Stripe's next delivery is applied.
      @bookings.forget(event.id)
      raise
    end
    Rails.logger.info("stripe webhook type=#{event.type} id=#{event.id} result=#{note}")
    200
  end

  private

  def apply(event, now)
    session = event.data.object
    booking_id = session.metadata&.[](:bookingId)
    return :ignored unless BookingStore.id?(booking_id)

    if event.type == "checkout.session.completed" && session.payment_status == "paid"
      note = @bookings.mark_paid(booking_id, session.id, now)
      # Someone else owns the slot. Cannot happen while the hold outlasts the
      # Checkout Session; if it does, refund the payment.
      Rails.logger.error("paid_for_taken_slot booking=#{booking_id} session=#{session.id}") if note == :conflict
      note
    elsif event.type == "checkout.session.expired"
      @bookings.release(booking_id, session.id)
      :released
    else
      :ignored
    end
  end
end
