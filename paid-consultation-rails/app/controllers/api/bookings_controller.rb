module Api
  # The client's routes, and the booking's status and token for both sides.
  # The client is anonymous: a random id in a cookie. Their booking opens only
  # in the browser that holds it.
  class BookingsController < BaseController
    CLIENT_COOKIE = "paid-consultation-client"

    rate_limit to: 10, within: 10.minutes, with: -> { too_many_requests }, only: :create, name: "book"
    rate_limit to: 30, within: 1.minute, with: -> { too_many_requests }, only: :token, name: "token"

    # GET /api/slots: the slots a client can book.
    def slots
      now = Rules.now
      free = bookings.slots(now).select { |s| s[:slot]["start"] > now && !Rules.holds_slot?(s[:booking], now) }
      render json: { slots: free.map { |s| s[:slot].slice("id", "start", "end", "price").merge(currency: Payments.currency) } }
    end

    # POST /api/bookings { slotId, name }: holds the slot and answers with the
    # address of a Stripe Checkout page. The booking stays pending until
    # Stripe's webhook says it was paid.
    def create
      slot_id = params[:slotId]
      name = params[:name].is_a?(String) ? params[:name].strip : ""
      if !slot_id.is_a?(String) || name.empty? || name.length > 60
        return render(json: { error: "slotId and a name of up to 60 characters are required." }, status: :unprocessable_content)
      end

      now = Rules.now
      booking = bookings.hold(slot_id, client_id(create: true), name, now)
      return render(json: { error: "This slot is not available." }, status: :not_found) if booking == :missing
      return render(json: { error: "Someone else has just booked this slot." }, status: :conflict) if booking == :taken

      begin
        session = Payments.new(bookings).create_checkout(booking, request.base_url, now)
      rescue StandardError
        bookings.release(booking["id"], nil)
        raise
      end
      bookings.set_checkout(booking["id"], session[:id], session[:url])
      render json: { bookingId: booking["id"], checkoutUrl: session[:url] }, status: :created
    end

    # GET /api/bookings/:id?as=client|consultant: the status, asked every few seconds.
    def show
      booking, role = booking_for(params[:id], params[:as])
      return render(json: { error: "no such booking" }, status: :not_found) unless booking

      now = Rules.now
      render json: {
        id: booking["id"], status: booking["status"], start: booking["start"], end: booking["end"],
        joinFrom: booking["start"] - Rules::JOIN_EARLY_MS, clientName: booking["client_name"],
        # For a client whose payment is not finished: back to Stripe Checkout.
        checkoutUrl: role == "client" && booking["status"] == "pending" && booking["hold_until"] > now ? booking["checkout_url"] : nil,
        # The server's clock, so that the page can count down correctly.
        now: now
      }
    end

    # POST /api/bookings/:id/token?as=client|consultant: a token for the booking's room (see BookingToken).
    def token
      booking, role = booking_for(params[:id], params[:as])
      return render(json: { error: "no such booking" }, status: :not_found) unless booking

      result = BookingToken.for_booking(api_secret, booking, role, Rules.now)
      if result[:token]
        render json: result
      else
        render json: { error: result[:error] }, status: result[:status]
      end
    end

    private

    # [booking, role] when this request may see the booking as `role`: the
    # consultant every booking, a client only their own.
    def booking_for(id, role)
      booking = bookings.booking(id)
      return [booking, role] if booking && role == "consultant" && consultant?

      client = client_id
      return [booking, role] if booking && role == "client" && client && ActiveSupport::SecurityUtils.secure_compare(booking["client_id"], client)

      [nil, nil]
    end

    # The client's id from their cookie; with create: true a new client gets one.
    def client_id(create: false)
      id = cookies[CLIENT_COOKIE]
      return id if id.to_s.match?(/\Ac-\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/)
      return nil unless create

      id = "c-#{SecureRandom.uuid}"
      cookies[CLIENT_COOKIE] = { value: id, expires: 180.days, httponly: true, same_site: :lax, secure: request.ssl? }
      id
    end
  end
end
