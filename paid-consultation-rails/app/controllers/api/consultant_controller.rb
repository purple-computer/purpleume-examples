module Api
  # The consultant's routes. All but the session routes need the consultant's cookie.
  class ConsultantController < BaseController
    before_action :require_consultant, only: %i[slots add_slot delete_slot]
    rate_limit to: 10, within: 10.minutes, with: -> { too_many_requests }, only: :sign_in, name: "sign-in"

    # GET /api/consultant/session: whether this browser is signed in.
    def session_state
      render json: { signedIn: consultant? }
    end

    # POST /api/consultant/session { passcode }: the mock sign-in.
    def sign_in
      value = ConsultantSession.new(consultant_passcode).sign_in(params[:passcode])
      return render(json: { error: "wrong passcode" }, status: :unauthorized) unless value

      cookies[ConsultantSession::COOKIE] = { value: value, expires: ConsultantSession::DURATION, httponly: true, same_site: :lax, secure: request.ssl? }
      render json: { signedIn: true }
    end

    # DELETE /api/consultant/session
    def sign_out
      cookies.delete(ConsultantSession::COOKIE, same_site: :lax)
      render json: { signedIn: false }
    end

    # GET /api/consultant/slots: every slot that has not ended, with its booking.
    def slots
      now = Rules.now
      render json: { slots: bookings.slots(now).map { |s|
        b = s[:booking]
        { id: s[:slot]["id"], start: s[:slot]["start"], end: s[:slot]["end"], price: s[:slot]["price"], currency: Payments.currency,
          booking: Rules.holds_slot?(b, now) ? { id: b["id"], status: b["status"], clientName: b["client_name"] } : nil }
      } }
    end

    # POST /api/consultant/slots { start: "<ISO 8601>", minutes: 30, price: 3000 }. Cents.
    def add_slot
      start = Time.iso8601(params[:start].to_s) rescue nil
      minutes = params[:minutes]
      price = params[:price]
      unless start && minutes.is_a?(Integer) && price.is_a?(Integer)
        return render(json: { error: "start (ISO 8601), minutes and price (cents) are required." }, status: :unprocessable_content)
      end

      start_ms = (start.to_r * 1000).to_i
      if (error = Rules.slot_error(start_ms, minutes, price, Rules.now))
        return render(json: { error: error }, status: :bad_request)
      end

      slot = bookings.add_slot(start_ms, minutes, price)
      return render(json: { error: "This slot overlaps another one." }, status: :conflict) unless slot

      render json: { id: slot["id"] }, status: :created
    end

    # DELETE /api/consultant/slots/:id
    def delete_slot
      case bookings.delete_slot(params[:id], Rules.now)
      when :missing then render json: { error: "no such slot" }, status: :not_found
      when :booked then render json: { error: "This slot is booked." }, status: :conflict
      else head :no_content
      end
    end

    private

    def require_consultant
      render json: { error: "sign in first" }, status: :unauthorized unless consultant?
    end
  end
end
