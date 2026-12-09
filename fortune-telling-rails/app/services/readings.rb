# Readings, the presences the webhooks reported and the reader's
# availability, in Rails.cache. Use Redis (REDIS_URL) in production: its
# locks are shared by every Puma process and server, so of two requests that
# change a reading at once, one waits for the other.
#
# A reading is a Hash. Its status:
#   pending     the client is in Stripe Checkout
#   authorized  Stripe holds the most the reading can cost (a verified webhook said so)
#   settling    the charge is being sent to Stripe
#   charged     the minutes were captured
#   released    nothing to charge, the hold was cancelled
#   expired     Checkout expired without payment
class Readings
  # Readings are kept this long, then the cache forgets them.
  KEEP = 60.days
  ID_RE = /\A[0-9a-f-]{36}\z/

  def self.store = new(Rails.cache)

  def self.new_id = SecureRandom.uuid

  # The room of a reading. The webhook finds the reading from the room name.
  def self.room_of(id) = "reading-#{id}"

  def self.id_of_room(room)
    m = /\Areading-([0-9a-f-]{36})\z/.match(room.to_s)
    m && m[1]
  end

  def self.id?(id) = id.is_a?(String) && ID_RE.match?(id)

  def initialize(cache)
    @cache = cache
  end

  def create(reading)
    put(reading)
    index { |ids| ids.merge(recent: [reading[:id], *ids[:recent]].first(100)) }
  end

  def get(id) = @cache.read("ft:reading:#{id}")

  # The newest readings, for the reader's page.
  def recent(limit) = ids[:recent].first(limit).filter_map { |id| get(id) }

  # Readings that are authorized or settling: the ones the sweep looks at.
  def active = ids[:active].filter_map { |id| get(id) }

  def set_checkout(id, session_id, url)
    change(id) { |r| r.merge(checkout_session_id: session_id, checkout_url: url) }
  end

  # pending -> authorized, from the verified Stripe webhook only. Safe to
  # call twice. Returns "authorized", "already" or "missing".
  def authorize(id, payment_intent_id, now)
    result = "missing"
    change(id) do |r|
      if r[:status] != "pending"
        result = r[:payment_intent_id] == payment_intent_id ? "already" : "missing"
        next nil
      end
      result = "authorized"
      r.merge(status: "authorized", payment_intent_id: payment_intent_id, authorized_at: now)
    end
    result
  end

  # pending -> expired, when its Checkout Session expired.
  def expire(id, session_id)
    change(id) { |r| r.merge(status: "expired") if r[:status] == "pending" && r[:checkout_session_id] == session_id }
  end

  # Sets the end of an authorized reading, once. False when it had ended already.
  def end_reading(id, reason, now)
    done = false
    change(id) do |r|
      next nil if r[:status] != "authorized" || r[:ended_at]

      done = true
      r.merge(ended_at: now, end_reason: reason)
    end
    done
  end

  # authorized and ended -> settling, with the minutes to charge, in one
  # step: of two callers at once, one gets the reading, the other nil. A
  # reading whose minutes were set before keeps them.
  def claim_settle(id, minutes)
    claimed = nil
    change(id) do |r|
      next nil if r[:status] != "authorized" || r[:ended_at].nil?

      claimed = r.merge(status: "settling", billed_minutes: r[:billed_minutes] || minutes)
    end
    claimed
  end

  # settling -> charged or released.
  def settled(id, status, amount)
    change(id) { |r| r.merge(status: status, amount: amount) if r[:status] == "settling" }
  end

  # settling -> authorized again, so that the next sweep tries again.
  def settle_failed(id)
    change(id) { |r| r.merge(status: "authorized") if r[:status] == "settling" }
  end

  # Merges one webhook's fields into a connection of the reading's room.
  def add_presence(id, update)
    locked("ft:lock:#{id}") do
      all = @cache.read("ft:presence:#{id}") || {}
      all[update[:sid]] = (all[update[:sid]] || {}).merge(update)
      @cache.write("ft:presence:#{id}", all, expires_in: KEEP)
    end
  end

  def presences(id) = (@cache.read("ft:presence:#{id}") || {}).values

  # The reader's page says "I am here" every 10 seconds; 0 means away.
  def reader_heartbeat(until_ms) = @cache.write("ft:reader-until", until_ms)

  def reader_available_until = @cache.read("ft:reader-until").to_i

  # True when key was remembered and has not expired.
  def seen?(key) = @cache.exist?("ft:seen:#{key}")

  # Remembers key: a webhook delivery that arrives again is skipped.
  def remember(key, expires_in) = @cache.write("ft:seen:#{key}", 1, expires_in: expires_in)

  # True at most once every `seconds`, whoever asks.
  def every?(key, seconds) = @cache.write("ft:every:#{key}", 1, unless_exist: true, expires_in: seconds)

  private

  # Applies the block to the reading under its lock. The block returns the
  # new reading, or nil to leave it as it is.
  def change(id)
    locked("ft:lock:#{id}") do
      r = get(id)
      next if r.nil?

      nxt = yield r
      next if nxt.nil?

      put(nxt)
      was_active = %w[authorized settling].include?(r[:status])
      is_active = %w[authorized settling].include?(nxt[:status])
      if was_active != is_active
        index do |ids|
          active = ids[:active] - [id]
          active << id if is_active
          ids.merge(active: active)
        end
      end
    end
  end

  def put(reading) = @cache.write("ft:reading:#{reading[:id]}", reading, expires_in: KEEP)

  def ids = @cache.read("ft:ids") || { recent: [], active: [] }

  def index
    locked("ft:lock:ids") { @cache.write("ft:ids", yield(ids)) }
  end

  # A lock in the cache: Redis' SET NX, or the memory store's monitor. Waits
  # up to 5 seconds for another request that holds it; a lock is forgotten
  # after 10 seconds if its holder died.
  def locked(name)
    token = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 5
    until @cache.write(name, token, unless_exist: true, expires_in: 10.seconds)
      raise "could not lock #{name}" if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.02
    end
    begin
      yield
    ensure
      @cache.delete(name) if @cache.read(name) == token
    end
  end
end
