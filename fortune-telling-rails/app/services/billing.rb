# The rules of a paid reading, without any I/O, so that they can be tested:
# who was in the room when (from purpleUMe's participant webhooks), how many
# minutes that makes, and what to do with a reading next.
#
# A presence is one connection of one participant, as the webhooks told it:
# { sid:, identity: "reader" | "client", joined_at: ms, left_at: ms,
# joined_hint: ms }. A participant who reconnects gets a new sid. Every field
# is set by one kind of event only, so events can arrive in any order and
# twice without one undoing another.
#
# Times are milliseconds since 1970 (UTC). Amounts are in the smallest unit
# of the currency (cents).
module Billing
  # The first seconds together are free: time to check the picture and sound.
  FREE_SECONDS = 30
  # A reading ends this long after the room emptied, unless someone comes back.
  EMPTY_END_MS = 2 * 60_000
  # An authorized reading that nobody joined is released after this.
  NO_SHOW_MS = 60 * 60_000
  # On top of the minutes bought: the longest a reading can stay open.
  OVERTIME_MS = 30 * 60_000
  # After a reading ends, the server waits this long for the last
  # participant.left events before it charges, unless they are all in.
  SETTLE_WAIT_MS = 60_000
  # The longest reading a client can buy at once, in minutes.
  MINUTE_CHOICES = [10, 20, 30].freeze

  module_function

  # The fields one participant.joined or participant.left event sets.
  # Applying the same event twice sets the same values. created: Unix seconds.
  def presence_update(type, created, sid, identity, duration_seconds = nil)
    at = created * 1000
    return { sid: sid, identity: identity, joined_at: at } if type == "participant.joined"

    update = { sid: sid, identity: identity, left_at: at }
    if duration_seconds.is_a?(Numeric) && duration_seconds >= 0
      # Deliveries are not ordered: until participant.joined arrives, the
      # join time is the leave time minus the duration.
      update[:joined_hint] = at - (duration_seconds * 1000).round
    end
    update
  end

  # The times role was in the room, until cut, merged: two connections of the
  # same person at once (a second tab, a reconnect) count once. A connection
  # that has not left yet counts until cut.
  def present_intervals(presences, role, cut)
    raw = presences.filter_map do |p|
      next unless p[:identity] == role

      start = p[:joined_at] || p[:joined_hint]
      next if start.nil?

      finish = [p[:left_at] || cut, cut].min
      [start, finish] if finish > start
    end
    raw.sort.each_with_object([]) do |(s, e), merged|
      if merged.any? && s <= merged.last[1]
        merged.last[1] = [merged.last[1], e].max
      else
        merged << [s, e]
      end
    end
  end

  # Seconds during which the reader and the client were both in the room, until cut.
  def together_seconds(presences, cut)
    a = present_intervals(presences, "reader", cut)
    b = present_intervals(presences, "client", cut)
    ms = 0
    i = j = 0
    while i < a.length && j < b.length
      start = [a[i][0], b[j][0]].max
      finish = [a[i][1], b[j][1]].min
      ms += finish - start if finish > start
      a[i][1] < b[j][1] ? i += 1 : j += 1
    end
    ms / 1000
  end

  # True when every connection that joined has also left.
  def everyone_left?(presences)
    presences.any? && presences.all? { |p| p[:left_at] }
  end

  # The minutes to charge for seconds together: every minute that was
  # started, once past FREE_SECONDS, and never more than the client
  # authorized. 0-29 s: 0, 30-60 s: 1, 61-120 s: 2, ...
  def billable_minutes(seconds, max_minutes)
    return 0 if seconds < FREE_SECONDS

    [(seconds / 60.0).ceil, max_minutes].min
  end

  # What to do with a reading now:
  #   { kind: :none }
  #   { kind: :end, reason:, close_room: }
  #   { kind: :settle, minutes:, amount: }  (0 minutes: release the hold)
  def decide(reading, presences, now)
    return { kind: :none } if reading[:status] != "authorized" || reading[:authorized_at].nil?

    if reading[:ended_at].nil?
      if together_seconds(presences, now) >= reading[:max_minutes] * 60
        return { kind: :end, reason: "limit", close_room: true }
      end
      if presences.empty?
        return now - reading[:authorized_at] >= NO_SHOW_MS ? { kind: :end, reason: "no_show", close_room: false } : { kind: :none }
      end
      if everyone_left?(presences) && now - presences.map { |p| p[:left_at] }.max >= EMPTY_END_MS
        return { kind: :end, reason: "empty", close_room: false }
      end
      if now - reading[:authorized_at] >= reading[:max_minutes] * 60_000 + OVERTIME_MS
        return { kind: :end, reason: "overtime", close_room: true }
      end

      return { kind: :none }
    end

    if !everyone_left?(presences) && presences.any? && now - reading[:ended_at] < SETTLE_WAIT_MS
      return { kind: :none }
    end

    # Nothing after the end counts: the room was closed then, and no new
    # token is given for an ended reading.
    minutes = reading[:billed_minutes] || billable_minutes(together_seconds(presences, reading[:ended_at]), reading[:max_minutes])
    { kind: :settle, minutes: minutes, amount: minutes * reading[:price_per_minute] }
  end

  # Whether a participant of this reading may get a token now: ok, not_authorized or ended.
  def join_decision(reading)
    return "not_authorized" if %w[pending expired].include?(reading[:status])
    return "ended" if reading[:status] != "authorized" || reading[:ended_at]

    "ok"
  end

  # PRICE_PER_MINUTE as a number, or the message that says what is wrong with it.
  def parse_price(value)
    value = value.to_s.strip
    return "Set PRICE_PER_MINUTE (see .env.example)." if value.empty?
    unless value.match?(/\A\d{1,6}\z/) && value.to_i.between?(1, 100_000)
      return "PRICE_PER_MINUTE must be a whole number from 1 to 100000, in the smallest unit of the currency (cents)."
    end

    value.to_i
  end
end
