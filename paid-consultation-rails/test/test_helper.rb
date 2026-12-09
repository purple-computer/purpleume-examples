ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# A made-up API key secret (the one of the SDKs' test vectors): the tests make
# no request to purpleUMe.
TEST_SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8".freeze

# Stands in for purpleUMe's REST API: records each request and answers with
# the next queued [status, body], or 204.
class FakePurpleume
  attr_reader :requests

  def initialize
    @requests = []
    @answers = []
  end

  def answer(status, body = "")
    @answers << [status, body]
  end

  def call(method, url, headers, body)
    @requests << { method: method, url: url, headers: headers, body: body && JSON.parse(body) }
    @answers.shift || [204, ""]
  end
end

module ActiveSupport
  class TestCase
    setup do
      @env_before = ENV.to_h
      ENV["PURPLEUME_API_SECRET"] = TEST_SECRET
      Rails.cache.clear
      @purpleume = FakePurpleume.new
      Purpleume::Client.transport = @purpleume
    end

    teardown do
      ENV.replace(@env_before)
      Purpleume::Client.transport = Purpleume::Client.method(:net_http)
    end

    # The claims of a token, without checking its signature.
    def claims_of(token)
      ::JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
    end
  end
end

STRIPE_WEBHOOK_SECRET = "whsec_test_paid_consultation".freeze
PASSCODE = "a passcode for the tests".freeze

# Stands in for Stripe's API: records each Checkout Session request and
# answers with a made-up session, or fails when fail is set.
class FakeStripe
  attr_reader :requests
  attr_accessor :fail

  Session = Struct.new(:id, :url)

  def initialize
    @requests = []
  end

  def call(params, opts)
    raise Stripe::APIConnectionError, "made-up failure" if fail

    @requests << { params: params, opts: opts }
    id = "cs_test_#{@requests.size}"
    Session.new(id, "https://checkout.stripe.test/c/pay/#{id}")
  end
end

# Requests as the consultant, as a client, and as Stripe, for the integration tests.
module ConsultationHelpers
  def self.included(base)
    base.setup do
      ENV["CONSULTANT_PASSCODE"] = PASSCODE
      ENV["STRIPE_SECRET_KEY"] = "sk_test_made_up"
      ENV["STRIPE_WEBHOOK_SECRET"] = STRIPE_WEBHOOK_SECRET
      ENV.delete("CURRENCY")
      @stripe = FakeStripe.new
      Payments.create_session = @stripe.method(:call)
    end
    base.teardown do
      Payments.create_session = Payments.default_create_session
    end
  end

  # A request with exactly the given cookie (or none): each call starts a fresh session.
  def as(cookie, method, path, params = nil)
    reset!
    headers = cookie ? { "Cookie" => cookie } : {}
    send(method, path, params: params&.to_json, headers: headers.merge("Content-Type" => "application/json"))
    response
  end

  def consultant_cookie
    "#{ConsultantSession::COOKIE}=#{ConsultantSession.new(PASSCODE).sign_in(PASSCODE)}"
  end

  def client_cookie(id)
    id && "#{Api::BookingsController::CLIENT_COOKIE}=#{id}"
  end

  # Publishes a slot starting in_minutes from now, as the consultant. Returns its id.
  def publish(in_minutes, minutes = 30, price = 3000)
    start = (Time.now + in_minutes * 60).utc.iso8601(3)
    res = as(consultant_cookie, :post, "/api/consultant/slots", { start: start, minutes: minutes, price: price })
    assert_equal 201, res.status, res.body
    res.parsed_body["id"]
  end

  # Books a slot as a new client: [booking id, client id, Checkout Session id].
  def book(slot_id, name = "Kim")
    res = as(nil, :post, "/api/bookings", { slotId: slot_id, name: name })
    assert_equal 201, res.status, res.body
    client = res.headers["Set-Cookie"].to_s[/#{Api::BookingsController::CLIENT_COOKIE}=([^;]+)/o, 1]
    [res.parsed_body["bookingId"], client, File.basename(res.parsed_body["checkoutUrl"])]
  end

  # Delivers a Stripe event signed the way Stripe signs it.
  def stripe_event(id, type, object, secret = STRIPE_WEBHOOK_SECRET)
    body = { id: id, object: "event", type: type, data: { object: object } }.to_json
    t = Time.now.to_i
    signature = "t=#{t},v1=#{OpenSSL::HMAC.hexdigest("SHA256", secret, "#{t}.#{body}")}"
    reset!
    post "/api/webhooks/stripe", params: body, headers: { "Content-Type" => "application/json", "Stripe-Signature" => signature }
    response
  end

  def pay(booking_id, session, event_id = "evt_paid")
    stripe_event(event_id, "checkout.session.completed",
      { id: session, object: "checkout.session", payment_status: "paid", metadata: { bookingId: booking_id } })
  end

  # A paid booking for a 30-minute slot starting in in_minutes: [booking, client].
  def paid(in_minutes)
    booking, client, session = book(publish(in_minutes))
    assert_equal 204, pay(booking, session).status
    [booking, client]
  end
end
