# The waiting queue, the current calls and the bans, kept in Rails.cache.
#
# Keys:
#   queue           the waiting visitors, oldest first
#   ticket/<id>     the visitor's ticket: waiting, or matched with a room and a
#                   peer; it expires when the visitor stops asking
#   call/<id>       the visitor's last call (room, peer, IP addresses)
#   recent/<id>     the people this visitor was paired with recently
#   ban/<key>       a ban, "id/<id>" or "ip/<address>"
#
# Every change to the queue happens while holding one lock, so two people who
# ask at the same moment can never both take the same waiting person. The lock
# is a cache write with unless_exist: Redis (SET NX) shares it between every
# server process; the memory store, only within one process.
class Matchmaker
  class Busy < StandardError; end

  # A waiting visitor who has not asked for this long has left.
  WAITING_TTL = 15.seconds
  # Two people who were paired are not paired again for this long.
  RECENT = 5.minutes
  # How long a call is remembered, so that it can still be reported.
  CALL_TTL = 2.hours
  # How many people in the queue are looked at for one match.
  SCAN = 50
  # How long someone who was reported or flagged stays out of matching.
  BAN = 24.hours
  # The lock frees itself after this long if a process dies while holding it.
  LOCK_TTL = 5.seconds
  # How long a request waits for the lock before giving up (Busy).
  LOCK_WAIT = 3.seconds

  def self.loopback?(ip)
    ip == "::1" || ip.match?(/\A(::ffff:)?127\./i)
  end

  def initialize(cache)
    @cache = cache
  end

  # Pairs the visitor with someone waiting, or puts them in the queue. The page
  # calls it again and again while it waits, and each call also says the
  # visitor is still there. Returns { status: :banned | :waiting | :matched, room:, peer: }.
  def match(id, ip)
    return { status: :banned } if banned?(id, ip)

    locked do
      ticket = @cache.read("ticket/#{id}")
      if ticket&.fetch("state") == "matched"
        @cache.write("ticket/#{id}", ticket, expires_in: WAITING_TTL)
        next { status: :matched, room: ticket["room"], peer: ticket["peer"] }
      end

      queue = @cache.read("queue") || []
      matched = nil
      queue.first(SCAN).each do |other|
        next if other == id

        theirs = @cache.read("ticket/#{other}")
        if theirs&.fetch("state") != "waiting"
          # They stopped asking: they closed the page.
          queue -= [other]
          next
        end
        next if recent?(id, other) || recent?(other, id)

        room = "random-#{SecureRandom.uuid}"
        queue -= [id, other]
        @cache.write("ticket/#{other}", { "state" => "matched", "room" => room, "peer" => id }, expires_in: WAITING_TTL)
        @cache.write("ticket/#{id}", { "state" => "matched", "room" => room, "peer" => other }, expires_in: WAITING_TTL)
        @cache.write("call/#{id}", { "room" => room, "peer" => other, "peer_ip" => theirs["ip"], "ip" => ip }, expires_in: CALL_TTL)
        @cache.write("call/#{other}", { "room" => room, "peer" => id, "peer_ip" => ip, "ip" => theirs["ip"] }, expires_in: CALL_TTL)
        remember(id, other)
        remember(other, id)
        matched = { status: :matched, room: room, peer: other }
        break
      end

      queue << id if matched.nil? && !queue.include?(id)
      @cache.write("queue", queue)
      @cache.write("ticket/#{id}", { "state" => "waiting", "ip" => ip }, expires_in: WAITING_TTL) if matched.nil?
      matched || { status: :waiting }
    end
  end

  # Takes the visitor out of the queue and out of their match.
  def leave(id)
    locked do
      @cache.write("queue", (@cache.read("queue") || []) - [id])
      @cache.delete("ticket/#{id}")
    end
  end

  # The call the visitor was last matched into ({ "room", "peer", "peer_ip", "ip" }),
  # for a while after it ends.
  def call(id)
    @cache.read("call/#{id}")
  end

  # Keeps an identity, and an IP address when known, out of matching.
  def ban(id, ip, duration: BAN)
    @cache.write("ban/id/#{id}", true, expires_in: duration)
    @cache.write("ban/ip/#{ip}", true, expires_in: duration) if ip.present?
  end

  private

  def banned?(id, ip)
    @cache.exist?("ban/id/#{id}") || (ip.present? && @cache.exist?("ban/ip/#{ip}"))
  end

  def remember(id, other)
    recent = @cache.read("recent/#{id}") || {}
    recent[other] = Time.now.to_i + RECENT.to_i
    @cache.write("recent/#{id}", recent, expires_in: RECENT)
  end

  def recent?(id, other)
    (@cache.read("recent/#{id}") || {}).fetch(other, 0) > Time.now.to_i
  end

  # Runs the block holding the queue's lock.
  def locked
    owner = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + LOCK_WAIT
    until @cache.write("lock", owner, unless_exist: true, expires_in: LOCK_TTL)
      raise Busy if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.05
    end
    begin
      yield
    ensure
      @cache.delete("lock") if @cache.read("lock") == owner
    end
  end
end
