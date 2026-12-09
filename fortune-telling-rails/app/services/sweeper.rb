# Moves readings on: ends a reading when its minutes are used up, the room
# has been empty for a while, or nobody came; then charges the minutes once
# the last webhooks had time to arrive. Safe to run often and from several
# places at once: each step is a change of state in the store that only one
# caller wins.
class Sweeper
  # The tests put a stand-in for purpleUMe's REST API here.
  cattr_accessor :rest_client

  def initialize(readings: Readings.store, payments: Payments.new, purpleume: nil)
    @readings = readings
    @payments = payments
    @purpleume = purpleume
  end

  # The REST client, made when a room is first closed (the API key secret is
  # needed then, not to start the app).
  def purpleume
    @purpleume ||= self.class.rest_client || begin
      secret = Rails.configuration.x.purpleume.api_secret
      raise MissingSetting, "Set PURPLEUME_API_SECRET (see .env.example)." if secret.empty?

      PurpleumeRest.new(secret)
    end
  end

  # What was done, for the log and the cron endpoint.
  def sweep(now)
    @readings.active.filter_map do |reading|
      note = step(reading, now)
      "#{reading[:id]}:#{note}" if note
    rescue StandardError => e
      # A network error: the next sweep tries again.
      Rails.logger.error("reading #{reading[:id]}: #{e.message}")
      nil
    end
  end

  # Ends a reading now (a button on either page) and closes its room.
  def end_now(reading, reason, now)
    return false unless @readings.end_reading(reading[:id], reason, now)

    Rails.logger.info("reading #{reading[:id]} ended: #{reason}")
    close_room(reading[:room])
    true
  end

  private

  def step(reading, now)
    decision = Billing.decide(reading, @readings.presences(reading[:id]), now)
    case decision[:kind]
    when :end
      return nil unless @readings.end_reading(reading[:id], decision[:reason], now)

      Rails.logger.info("reading #{reading[:id]} ended: #{decision[:reason]}")
      close_room(reading[:room]) if decision[:close_room]
      "ended:#{decision[:reason]}"
    when :settle
      claimed = @readings.claim_settle(reading[:id], decision[:minutes])
      return nil if claimed.nil?

      # A reading whose charge failed before keeps the minutes decided then.
      minutes = claimed[:billed_minutes]
      amount = minutes * claimed[:price_per_minute]
      begin
        result = @payments.settle(claimed, amount)
      rescue StandardError
        @readings.settle_failed(reading[:id])
        raise
      end
      @readings.settled(reading[:id], result, result == "charged" ? amount : 0)
      Rails.logger.info("reading #{reading[:id]} settled: #{result}, #{minutes} min, #{amount}")
      "#{result}:#{minutes}"
    end
  end

  def close_room(room)
    # Disconnects whoever is still in the room.
    purpleume.close_room(room)
  rescue StandardError => e
    # To the log: the tokens of an ended reading are refused anyway.
    Rails.logger.error("closing room #{room}: #{e.message}")
  end
end
