require "test_helper"

class BookingTest < ActionDispatch::IntegrationTest
  include ConsultationHelpers

  test "booking holds the slot and starts a Checkout Session" do
    slot = publish(60, 30, 4500)
    assert_equal 1, as(nil, :get, "/api/slots").parsed_body["slots"].size
    booking, = book(slot)

    request = @stripe.requests[0]
    price = request[:params][:line_items][0][:price_data]
    assert_equal 4500, price[:unit_amount]
    assert_equal "usd", price[:currency]
    assert_equal booking, request[:params][:metadata][:bookingId]
    assert request[:params][:success_url].end_with?("/booking/#{booking}")
    assert_equal "checkout-#{booking}", request[:opts][:idempotency_key]

    # Held: nobody else sees it or takes it.
    assert_empty as(nil, :get, "/api/slots").parsed_body["slots"]
    assert_equal 409, as(nil, :post, "/api/bookings", { slotId: slot, name: "Lee" }).status
  end

  test "if Stripe fails the slot is free again" do
    slot = publish(60)
    @stripe.fail = true
    assert_raises(Stripe::APIConnectionError) { as(nil, :post, "/api/bookings", { slotId: slot, name: "Kim" }) }
    assert_equal 1, as(nil, :get, "/api/slots").parsed_body["slots"].size
  end

  test "only a verified webhook makes a booking paid" do
    booking, client, session = book(publish(60))
    status = -> { as(client_cookie(client), :get, "/api/bookings/#{booking}?as=client").parsed_body }
    assert_equal "pending", status.call["status"]

    # A wrong signature, a session that is not this booking's, or an unpaid one change nothing.
    assert_equal 400, stripe_event("evt_x", "checkout.session.completed", { id: session, payment_status: "paid", metadata: { bookingId: booking } }, "whsec_other").status
    assert_equal 204, stripe_event("evt_y", "checkout.session.completed", { id: "cs_other", payment_status: "paid", metadata: { bookingId: booking } }).status
    assert_equal 204, stripe_event("evt_z", "checkout.session.completed", { id: session, payment_status: "unpaid", metadata: { bookingId: booking } }).status
    assert_equal "pending", status.call["status"]
    assert_equal 400, post_unsigned.status

    assert_equal 204, pay(booking, session).status
    assert_equal({ "status" => "paid", "checkoutUrl" => nil }, status.call.slice("status", "checkoutUrl"))
    # The same delivery again is skipped.
    assert_equal 204, pay(booking, session).status
  end

  test "an expired checkout frees the slot" do
    slot = publish(60)
    booking, client, session = book(slot)
    assert_equal 204, stripe_event("evt_exp", "checkout.session.expired", { id: session, metadata: { bookingId: booking } }).status
    assert_equal "expired", as(client_cookie(client), :get, "/api/bookings/#{booking}?as=client").parsed_body["status"]
    assert_equal 1, as(nil, :get, "/api/slots").parsed_body["slots"].size
  end

  test "the booking opens only for its client and the consultant" do
    booking, client = book(publish(60))
    assert_equal 200, as(client_cookie(client), :get, "/api/bookings/#{booking}?as=client").status
    assert_equal 404, as(client_cookie("c-00000000-0000-0000-0000-000000000000"), :get, "/api/bookings/#{booking}?as=client").status
    assert_equal 404, as(client_cookie(client), :get, "/api/bookings/#{booking}?as=consultant").status
    body = as(consultant_cookie, :get, "/api/bookings/#{booking}?as=consultant").parsed_body
    assert_equal "Kim", body["clientName"]
    assert_nil body["checkoutUrl"]
  end

  test "the secret and the passcode are not in the pages" do
    assert_equal 200, as(nil, :get, "/healthz").status
    ["/", "/consultant", "/booking/00000000-0000-0000-0000-000000000000"].each do |page|
      res = as(nil, :get, page)
      assert_equal 200, res.status, page
      assert_not_includes res.body, TEST_SECRET
      assert_not_includes res.body, PASSCODE
    end
  end

  test "bookings are limited" do
    slot = publish(60)
    10.times { as(nil, :post, "/api/bookings", { slotId: slot, name: "Kim" }) }
    assert_equal 429, as(nil, :post, "/api/bookings", { slotId: slot, name: "Kim" }).status
  end

  test "a missing setting is answered with what to set" do
    ENV.delete("STRIPE_SECRET_KEY")
    res = as(nil, :get, "/api/slots")
    assert_equal 500, res.status
    assert_equal "Set STRIPE_SECRET_KEY in .env (see .env.example).", res.parsed_body["error"]
  end

  private

  def post_unsigned
    reset!
    post "/api/webhooks/stripe", params: "{}", headers: { "Content-Type" => "application/json" }
    response
  end
end
