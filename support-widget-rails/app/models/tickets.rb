# The queue of visitors, kept in Rails.cache as hashes.
#
# A ticket is one visitor's call:
#   { id, key_hash, name, page, origin, state, created_at, agent, agent_name }
# state is "waiting" until an agent answers, then "accepted", then "ended".
#
# Keys, all under "sw:":
#   sw:t:<id>   a ticket; it expires when nobody needs it any more
#   sw:q        the ids of the waiting tickets, oldest first
#
# Changes happen while holding one lock, so two agents cannot answer the same
# visitor. The lock is a cache entry written only when it does not exist (SET
# NX on Redis): with REDIS_URL, every Puma process and server shares it.
class Tickets
  # A waiting visitor whose widget has not asked for this long has left.
  WAIT = 30.seconds
  # How long an answered call is kept, so that both sides can reconnect.
  CALL = 2.hours
  # How long an ended call is remembered, so that the widget learns it ended.
  ENDED = 10.minutes
  # At most this many people wait at once; the next ones are told to try later.
  MAX_WAITING = 50
  LOCK = "sw:lock"
  UUID = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/

  class Busy < StandardError; end

  def initialize(cache: Rails.cache)
    @cache = cache
  end

  def self.room_of(id) = "support-#{id}"
  def self.hash_key(key) = Digest::SHA256.hexdigest(key)
  def self.now_ms = (Time.now.to_f * 1000).to_i

  # Puts a visitor in the queue. Returns [ticket, key] (the key only this
  # widget holds), or nil when the queue is full.
  def create(name:, page:, origin:)
    locked do
      waiting_ids = waiting.map { |t| t["id"] }
      next nil if waiting_ids.size >= MAX_WAITING

      key = SecureRandom.urlsafe_base64(24)
      ticket = {
        "id" => SecureRandom.uuid, "key_hash" => self.class.hash_key(key), "name" => name, "page" => page,
        "origin" => origin, "state" => "waiting", "created_at" => self.class.now_ms, "agent" => "", "agent_name" => ""
      }
      @cache.write("sw:t:#{ticket["id"]}", ticket, expires_in: WAIT)
      @cache.write("sw:q", waiting_ids + [ticket["id"]])
      [ticket, key]
    end
  end

  def get(id)
    id.is_a?(String) && id.match?(UUID) ? @cache.read("sw:t:#{id}") : nil
  end

  # The ticket when the key is the one its widget got. A waiting ticket lives on.
  def for_visitor(id, key)
    ticket = get(id)
    return nil unless ticket && key.is_a?(String)
    return nil unless ActiveSupport::SecurityUtils.secure_compare(ticket["key_hash"], self.class.hash_key(key))

    @cache.write("sw:t:#{id}", ticket, expires_in: WAIT) if ticket["state"] == "waiting"
    ticket
  end

  # Waiting tickets, oldest first.
  def waiting
    Array(@cache.read("sw:q")).filter_map { |id| (t = get(id)) && t["state"] == "waiting" ? t : nil }
  end

  # Gives a waiting ticket to an agent. Nil when it was not waiting (someone
  # else answered, or the visitor left).
  def accept(id, agent:, agent_name:)
    locked do
      ticket = get(id)
      next nil unless ticket && ticket["state"] == "waiting"

      ticket = ticket.merge("state" => "accepted", "agent" => agent, "agent_name" => agent_name)
      @cache.write("sw:t:#{id}", ticket, expires_in: CALL)
      @cache.write("sw:q", waiting.map { |t| t["id"] } - [id])
      ticket
    end
  end

  # Marks the ticket ended. Returns the ticket as it was before.
  def finish(id)
    locked do
      ticket = get(id)
      next nil unless ticket

      @cache.write("sw:t:#{id}", ticket.merge("state" => "ended"), expires_in: ENDED)
      @cache.write("sw:q", waiting.map { |t| t["id"] } - [id])
      ticket
    end
  end

  private

  # Runs the block while holding the lock: waits up to 3 seconds for it, and
  # the lock lets go by itself after 5 seconds if a process dies holding it.
  def locked
    token = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3
    until @cache.write(LOCK, token, unless_exist: true, expires_in: 5.seconds)
      raise Busy, "the queue stayed locked for 3 seconds" if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.02
    end
    begin
      yield
    ensure
      @cache.delete(LOCK) if @cache.read(LOCK) == token
    end
  end
end
