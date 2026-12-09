require "test_helper"

# The whole flow through the routes, with the stand-ins for Stripe and for
# purpleUMe's REST API: the reader's sign-in, starting a reading, the Stripe
# webhook, tokens, purpleUMe's webhook, the end and the charge.
class ReadingFlowTest < ActionDispatch::IntegrationTest
  PURPLEUME_SECRET = "whsec_test_purpleume"
  STRIPE_SECRET = "whsec_test_stripe"

  def now_ms = (Time.now.to_f * 1000).to_i

  # A browser: GET a page for the CSRF token, then JSON with it.
  def browser(page = "/")
    open_session.tap do |s|
      s.get page
      s.instance_variable_set(:@csrf, s.response.body[/name="csrf-token" content="([^"]+)"/, 1])
    end
  end

  def call(s, method, path, body = nil)
    headers = { "X-CSRF-Token" => s.instance_variable_get(:@csrf), "Accept" => "application/json" }
    s.public_send(method, path, params: body&.to_json, headers: body ? headers.merge("Content-Type" => "application/json") : headers)
    s.response.parsed_body.presence || {}
  end

  def signed_in_reader
    browser("/reader").tap do |r|
      assert_equal "wrong passcode", call(r, :post, "/api/reader/session", { passcode: "not the passcode" })["error"]
      answer = call(r, :post, "/api/reader/session", { passcode: "correct horse battery" })
      assert answer["signedIn"]
      r.instance_variable_set(:@csrf, answer["csrfToken"])
      assert call(r, :post, "/api/reader/availability", { available: true })["available"]
    end
  end

  def stripe_event(type, object, id: "evt_#{SecureRandom.hex(6)}")
    payload = JSON.generate(id: id, object: "event", type: type, data: { object: object })
    t = Time.now
    header = Stripe::Webhook::Signature.generate_header(t, Stripe::Webhook::Signature.compute_signature(t, payload, STRIPE_SECRET))
    post "/api/webhooks/stripe", params: payload, headers: { "Stripe-Signature" => header, "Content-Type" => "application/json" }
    response.status
  end

  def hold(reading_id, amount: 1500, currency: "usd", intent: "pi_#{reading_id[0, 8]}")
    { id: intent, object: "payment_intent", status: "requires_capture", currency: currency,
      amount_capturable: amount, metadata: { readingId: reading_id } }
  end

  def purpleume_event(type, reading_id, identity, sid, created: Time.now.to_i, duration: nil, id: "evt_#{SecureRandom.hex(6)}", secret: PURPLEUME_SECRET)
    data = { room: { name: "reading-#{reading_id}", sid: "rm_1" }, participant: { sid: sid, identity: identity } }
    data[:durationSeconds] = duration if duration
    body = JSON.generate(id: id, type: type, created: created, region: "global", project: "prj_1", data: data)
    t = Time.now.to_i
    post "/api/webhooks/purpleume", params: body,
         headers: { "Purpleume-Signature" => "t=#{t},v1=#{PurpleumeWebhook.signature(secret, t, body)}", "Content-Type" => "application/json" }
    response.status
  end

  def claims_of(token)
    part = token.split(".")[1]
    JSON.parse(Base64.urlsafe_decode64(part + "=" * (-part.length % 4)))
  end

  def start_reading(client, minutes: 10)
    answer = call(client, :post, "/api/readings", { name: "Aiko", minutes: minutes })
    assert_equal 201, client.response.status, answer.inspect
    answer["readingId"]
  end

  test "GET /healthz" do
    get "/healthz"
    assert_response :success
  end

  test "a request without the CSRF token is refused" do
    s = browser
    s.post "/api/readings", params: { name: "Aiko", minutes: 10 }.to_json, headers: { "Content-Type" => "application/json" }
    assert_equal 422, s.response.status
  end

  test "nobody starts a reading while the reader is away, nor with a bad length" do
    client = browser
    assert_equal "Choose 10, 20, 30 minutes.", call(client, :post, "/api/readings", { name: "Aiko", minutes: 15 })["error"]
    call(client, :post, "/api/readings", { name: "Aiko", minutes: 10 })
    assert_equal 409, client.response.status
  end

  test "the whole reading: hold, tokens, minutes, end, charge" do
    reader = signed_in_reader
    client = browser
    assert call(client, :get, "/api/status")["readerAvailable"]
    id = start_reading(client)

    # The Checkout Session asked Stripe for a hold of 10 minutes at 1.50.
    checkout = FAKE_STRIPE.last("/v1/checkout/sessions")
    assert_equal "manual", checkout.params["payment_intent_data[capture_method]"]
    assert_equal id, checkout.params["payment_intent_data[metadata][readingId]"]
    assert_equal "10", checkout.params["line_items[0][quantity]"]
    assert_equal "150", checkout.params["line_items[0][price_data][unit_amount]"]
    assert_equal "checkout-#{id}", checkout.idempotency_key
    assert_equal "Bearer sk_test_fake", checkout.authorization

    # Not paid yet: no token.
    assert_equal "not_authorized", call(client, :post, "/api/readings/#{id}/token?as=client")["error"]
    assert_equal 403, client.response.status

    # A forged Stripe webhook changes nothing; a hold of less than the whole amount neither.
    post "/api/webhooks/stripe", params: "{}", headers: { "Stripe-Signature" => "t=1,v1=00" }
    assert_response :bad_request
    assert_equal 204, stripe_event("payment_intent.amount_capturable_updated", hold(id, amount: 1499))
    assert_equal "pending", call(client, :get, "/api/readings/#{id}?as=client")["status"]

    # The verified webhook makes it paid for, once.
    event_id = "evt_hold_#{id[0, 8]}"
    assert_equal 204, stripe_event("payment_intent.amount_capturable_updated", hold(id), id: event_id)
    assert_equal 204, stripe_event("payment_intent.amount_capturable_updated", hold(id), id: event_id)
    assert_equal "authorized", call(client, :get, "/api/readings/#{id}?as=client")["status"]

    # Tokens: the server picks the room and the identity, with moderation on.
    claims = claims_of(call(client, :post, "/api/readings/#{id}/token?as=client")["token"])
    assert_equal ["reading-#{id}", "client", "Aiko", true], claims.values_at("room", "sub", "name", "moderation")
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false }, claims["grants"])
    assert_equal 300, claims["exp"] - claims["iat"]
    assert_equal "reader", claims_of(call(reader, :post, "/api/readings/#{id}/token?as=reader")["token"])["sub"]

    # Another browser, or a client asking as the reader, gets nothing.
    other = browser
    call(other, :post, "/api/readings/#{id}/token?as=client")
    assert_equal 404, other.response.status
    call(client, :post, "/api/readings/#{id}/token?as=reader")
    assert_equal 404, client.response.status

    # purpleUMe's webhook: 150 seconds together, in any order, twice.
    t0 = Time.now.to_i
    assert_equal 400, purpleume_event("participant.joined", id, "reader", "pa_r", created: t0, secret: "whsec_other")
    assert_equal 204, purpleume_event("participant.left", id, "client", "pa_c", created: t0 + 160, duration: 150, id: "evt_left_c")
    assert_equal 204, purpleume_event("participant.joined", id, "reader", "pa_r", created: t0)
    assert_equal 204, purpleume_event("participant.joined", id, "client", "pa_c", created: t0 + 10)
    assert_equal 204, purpleume_event("participant.left", id, "client", "pa_c", created: t0 + 160, duration: 150, id: "evt_left_c")
    assert_equal 204, purpleume_event("participant.joined", id, "someone", "pa_x", created: t0)

    travel 170.seconds do
      view = call(client, :get, "/api/readings/#{id}?as=client")
      assert_equal 150, view["togetherSeconds"]
      assert_equal 3, view["minutesSoFar"]

      # The client ends it: the room is closed, no more tokens.
      assert call(client, :post, "/api/readings/#{id}/end?as=client")["ended"]
      assert_equal ["reading-#{id}"], Sweeper.rest_client.closed
      call(client, :post, "/api/readings/#{id}/token?as=client")
      assert_equal 409, client.response.status
    end

    # The reader's participant.left is late: the charge waits up to a minute,
    # and a failed capture is tried again with the same minutes.
    travel 200.seconds do
      assert_equal [], Sweeper.new.sweep(now_ms), "waits for the reader's participant.left"
    end
    travel 240.seconds do
      FAKE_STRIPE.fail_next = true
      assert_equal [], Sweeper.new.sweep(now_ms)
      assert_equal "authorized", Readings.store.get(id)[:status]
      done = Sweeper.new.sweep(now_ms)
      assert_equal ["#{id}:charged:3"], done
      assert_equal [], Sweeper.new.sweep(now_ms), "charged once"
    end
    capture = FAKE_STRIPE.last("/capture")
    assert_equal "/v1/payment_intents/pi_#{id[0, 8]}/capture", capture.path
    assert_equal "450", capture.params["amount_to_capture"]
    assert_equal "capture-#{id}", capture.idempotency_key

    view = call(client, :get, "/api/readings/#{id}?as=client")
    assert_equal ["charged", 3, 450], view.values_at("status", "billedMinutes", "amount")
    assert_equal "charged", call(reader, :get, "/api/reader/readings")["readings"].first["status"]
  end

  test "a reading nobody joined is released after an hour, and the room stays as it is" do
    signed_in_reader
    client = browser
    id = start_reading(client)
    stripe_event("payment_intent.amount_capturable_updated", hold(id))
    travel 61.minutes do
      assert_equal ["#{id}:ended:no_show"], Sweeper.new.sweep(now_ms)
      assert_equal ["#{id}:released:0"], Sweeper.new.sweep(now_ms)
    end
    assert_equal "/v1/payment_intents/pi_#{id[0, 8]}/cancel", FAKE_STRIPE.last("/cancel").path
    assert_equal [], Sweeper.rest_client.closed
  end

  test "an expired Checkout marks the reading expired" do
    signed_in_reader
    client = browser
    id = start_reading(client)
    session_id = FAKE_STRIPE.last("/v1/checkout/sessions") && Readings.store.get(id)[:checkout_session_id]
    stripe_event("checkout.session.expired", { id: session_id, object: "checkout.session", metadata: { readingId: id } })
    assert_equal "expired", call(client, :get, "/api/readings/#{id}?as=client")["status"]
  end

  test "the cron sweep asks for CRON_SECRET when it is set" do
    Rails.configuration.x.reading.cron_secret = "a-cron-secret-of-16"
    get "/api/cron/sweep"
    assert_response :unauthorized
    get "/api/cron/sweep", headers: { "Authorization" => "Bearer a-cron-secret-of-16" }
    assert_response :success
  ensure
    Rails.configuration.x.reading.cron_secret = ""
  end
end
