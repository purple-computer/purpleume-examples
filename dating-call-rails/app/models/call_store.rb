# The calls, the blocks and the webhook event ids, kept in Rails.cache.
#
# Keys, all under "dc:":
#   dc:c:<id>        a call (see Call), kept for two hours so that it can still be reported
#   dc:u:<user>      the id of the user's latest call
#   dc:b:<a>|<b>     <a> blocked <b>: the two cannot call each other
#   dc:e:<event id>  a webhook event that was handled
#
# Starting, answering and ending a call happen while holding one lock, so two
# people calling each other at the same moment get one call, not two. The
# lock is a cache entry written only when it does not exist (SET NX on
# Redis): with REDIS_URL, every Puma process and server shares it.
#
# In your application this is the part of your backend that rings the other
# person. Most apps already have a way to reach a user's browser or phone
# (Action Cable, push notifications); the page here asks once a second.
class CallStore
  KEEP = 2.hours
  LOCK = "dc:lock"

  class Busy < StandardError; end

  def initialize(cache: Rails.cache, room_prefix: "call")
    @cache = cache
    @room_prefix = room_prefix
  end

  # Starts ringing callee, unless one of the two is already in a call that is
  # not over, or one blocked the other. Returns the call, :busy or :blocked.
  def start(caller, callee)
    return :blocked if blocked?(caller, callee)

    locked do
      next :busy if [caller, callee].any? { |user| (call = latest(user)) && !call.ended? }

      now = self.class.now
      # The room name: new for every call, and made by the server.
      call = Call.new(id: "#{@room_prefix}-#{SecureRandom.uuid}", caller: caller, callee: callee,
                      state: Call::RINGING, created: now, caller_seen: now)
      save(call)
      @cache.write("dc:u:#{caller}", call.id, expires_in: KEEP)
      @cache.write("dc:u:#{callee}", call.id, expires_in: KEEP)
      call
    end
  end

  # The user's latest call (also for a while after it ended, so that the page
  # can say why), and a note that the user is still there.
  def poll(user)
    locked do
      call = latest(user)
      next call if call.nil? || call.ended?

      if call.caller == user
        call.caller_seen = self.class.now
      else
        call.callee_seen = self.class.now
      end
      save(call)
      call
    end
  end

  def get(id) = read(id)

  # The person called answers. Nil unless the call was ringing for them.
  def accept(id, user)
    locked do
      call = read(id)
      next nil if call.nil? || call.state != Call::RINGING || call.callee != user

      call.state = Call::ACTIVE
      call.callee_seen = self.class.now
      save(call)
      call
    end
  end

  # Ends the call, unless it has ended already. Returns it as it is now.
  def finish(id, reason, by)
    locked do
      call = read(id)
      if call && !call.ended?
        call.state = Call::ENDED
        call.reason = reason
        call.ended_by = by
        save(call)
      end
      call
    end
  end

  # Keeps blocker and blocked from calling each other.
  def block(blocker, blocked, expires_in)
    @cache.write("dc:b:#{blocker}|#{blocked}", true, expires_in: expires_in)
  end

  def blocked?(a, b) = @cache.exist?("dc:b:#{a}|#{b}") || @cache.exist?("dc:b:#{b}|#{a}")

  # True the first time a webhook event id is seen within a day.
  def once(event_id) = @cache.write("dc:e:#{event_id}", true, unless_exist: true, expires_in: 1.day) ? true : false

  # Forgets an event id of once, so that the next delivery is handled again.
  def forget(event_id) = @cache.delete("dc:e:#{event_id}")

  def self.now = (Time.now.to_r * 1000).to_i

  private

  def latest(user)
    id = @cache.read("dc:u:#{user}")
    id.is_a?(String) ? read(id) : nil
  end

  # The call, ended first if it has run out (see Call#expiry).
  def read(id)
    stored = @cache.read("dc:c:#{id}")
    return nil unless stored.is_a?(Hash)

    call = Call.from_h(stored)
    if (reason = call.expiry(self.class.now))
      call.state = Call::ENDED
      call.reason = reason
      save(call)
    end
    call
  end

  def save(call)
    left = KEEP.to_i * 1000 - (self.class.now - call.created)
    @cache.write("dc:c:#{call.id}", call.to_h, expires_in: [left / 1000, 1].max)
  end

  # Runs the block while holding the lock: waits up to 3 seconds for it, and
  # the lock lets go by itself after 5 seconds if a process dies holding it.
  def locked
    token = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3
    until @cache.write(LOCK, token, unless_exist: true, expires_in: 5.seconds)
      raise Busy, "the calls stayed locked for 3 seconds" if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.02
    end
    begin
      yield
    ensure
      @cache.delete(LOCK) if @cache.read(LOCK) == token
    end
  end
end
