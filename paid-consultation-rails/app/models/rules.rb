# The rules of the service. Times are milliseconds since 1970 (UTC); prices are in cents.
module Rules
  # People can join this long before the start, to check their camera.
  JOIN_EARLY_MS = 5 * 60_000
  # A token is for joining: ten minutes, or less near the end of the slot.
  TOKEN_TTL_SECONDS = 600
  # The shortest token purpleUMe accepts.
  MIN_TOKEN_TTL_SECONDS = 60
  # The Checkout Session expires after 30 minutes (the shortest Stripe allows).
  # The slot is held a minute longer, so nobody else can take it while the
  # first client can still pay.
  CHECKOUT_EXPIRES_SECONDS = 30 * 60
  HOLD_MS = (CHECKOUT_EXPIRES_SECONDS + 60) * 1000
  MIN_MINUTES = 15
  MAX_MINUTES = 120
  # Stripe's minimum for USD is 50 cents.
  MIN_PRICE = 50
  MAX_PRICE = 100_000
  # Slots can be published up to this far ahead.
  MAX_AHEAD_MS = 90 * 24 * 3_600_000

  module_function

  def now
    (Time.now.to_r * 1000).to_i
  end

  # Checks a slot the consultant wants to publish. Returns an error message, or nil.
  def slot_error(start, minutes, price, now)
    return "The start must be in the future." if start <= now
    return "The start must be within 90 days." if start > now + MAX_AHEAD_MS
    return "The length must be #{MIN_MINUTES} to #{MAX_MINUTES} minutes." unless minutes.between?(MIN_MINUTES, MAX_MINUTES)
    return "The price must be from 0.50 to 1,000.00." unless price.between?(MIN_PRICE, MAX_PRICE)

    nil
  end

  # Whether a participant of this booking may get a token now, and for how
  # long. Only a paid booking, only from JOIN_EARLY_MS before the start until
  # the end. The token never outlives the slot: whoever leaves after the end
  # cannot come back with it. Returns { ok: true, ttl: } or { ok: false, status:, error: }.
  def token_decision(booking, now)
    return { ok: false, status: 403, error: "not_paid" } if booking["status"] != "paid"
    return { ok: false, status: 403, error: "too_early" } if now < booking["start"] - JOIN_EARLY_MS

    left = (booking["end"] - now) / 1000
    return { ok: false, status: 409, error: "ended" } if left < MIN_TOKEN_TTL_SECONDS

    { ok: true, ttl: [TOKEN_TTL_SECONDS, left].min }
  end

  # True when the booking keeps its slot from anybody else.
  def holds_slot?(booking, now)
    !booking.nil? && (booking["status"] == "paid" || (booking["status"] == "pending" && booking["hold_until"] > now))
  end
end
