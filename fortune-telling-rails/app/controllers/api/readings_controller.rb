# Starting a reading, its status, its tokens and its end.
class Api::ReadingsController < ApplicationController
  include ClientIdentity
  include ReaderSession
  include RateLimits
  limit "start", 10, 10.minutes, only: :create
  limit "status", 120, 1.minute, only: :show
  limit "token", 30, 1.minute, only: %i[token finish]

  before_action :find_reading, except: :create

  # The price of a minute, in the smallest unit of the currency.
  def self.price_per_minute
    price = Billing.parse_price(Rails.configuration.x.reading.price_per_minute)
    raise MissingSetting, price if price.is_a?(String)

    price
  end

  # POST /api/readings {"minutes": 10|20|30, "name": "..."}: starts a reading
  # and answers with the address of a Stripe Checkout page, where the client
  # puts a hold on their card for those minutes. The reading stays pending
  # until Stripe's webhook says the hold is in place.
  def create
    name = params[:name].to_s.strip[0, 60]
    minutes = params[:minutes]
    return render(json: { error: "Enter your name." }, status: :bad_request) if name.empty?
    unless minutes.is_a?(Integer) && Billing::MINUTE_CHOICES.include?(minutes)
      return render(json: { error: "Choose #{Billing::MINUTE_CHOICES.join(', ')} minutes." }, status: :bad_request)
    end

    price = self.class.price_per_minute
    payments = Payments.new
    payments.request_options # a missing key is reported before anything is saved
    now = now_ms
    store = Readings.store
    if store.reader_available_until <= now
      return render(json: { error: "The reader is not available right now." }, status: :conflict)
    end

    id = Readings.new_id
    reading = {
      id: id, room: Readings.room_of(id), client_id: client_id!, client_name: name,
      max_minutes: minutes, price_per_minute: price, currency: Payments.currency,
      status: "pending", created_at: now, checkout_session_id: nil, checkout_url: nil,
      payment_intent_id: nil, authorized_at: nil, ended_at: nil, end_reason: nil,
      billed_minutes: nil, amount: nil
    }
    store.create(reading)
    checkout = payments.create_checkout(reading, request.base_url, now)
    store.set_checkout(id, checkout[:id], checkout[:url])
    render json: { readingId: id, checkoutUrl: checkout[:url] }, status: :created
  end

  # GET /api/readings/:id?as=client|reader: the status and the minutes so far.
  def show
    render json: ReadingView.page(@reading, Readings.store.presences(@reading[:id]), @role, now_ms)
  end

  # POST /api/readings/:id/token?as=client|reader: a token for the reading's
  # room. Only once Stripe holds the payment, and never after the reading
  # ended. The page asks again (getToken) when it reconnects.
  def token
    decision = Billing.join_decision(@reading)
    return render(json: { error: decision }, status: decision == "ended" ? :conflict : :forbidden) if decision != "ok"

    render json: { token: ReadingTokens.mint(@reading, @role) }
  end

  # POST /api/readings/:id/end?as=client|reader: either side ends the reading.
  # The server closes the room, and charges the minutes shortly after, once
  # the last webhooks are in. Before anyone joined, this cancels the reading
  # and releases the hold on the card.
  def finish
    reason = @role == "reader" ? "ended_by_reader" : "ended_by_client"
    render json: { ended: Sweeper.new.end_now(@reading, reason, now_ms) }
  end

  private

  # The reading and the role, when the request may see it in that role: the
  # reader sees every reading, a client only their own.
  def find_reading
    response.headers["Cache-Control"] = "no-store"
    @role = params[:as]
    ok = Readings.id?(params[:id]) &&
         ((@role == "reader" && reader?) || @role == "client") &&
         (@reading = Readings.store.get(params[:id])) &&
         (@role == "reader" || @reading[:client_id] == client_id)
    render json: { error: "no such reading" }, status: :not_found unless ok
  end
end
