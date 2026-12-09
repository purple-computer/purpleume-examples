# The visits, their links and the patients' sessions, kept in Rails.cache.
#
# Keys, all under "th:":
#   th:visits      the ids of the visits, newest first
#   th:v:<id>      a visit (see Visit)
#   th:k:<hash>    the visit of a link key; only the SHA-256 of the key is kept
#   th:r:<room>    the visit of a room name, for the webhook
#   th:e:<id>      a webhook event that was handled
#
# Every change happens while holding one lock, so a patient is admitted once
# and a link opened twice leaves one session. The lock is a cache entry
# written only when it does not exist (SET NX on Redis): with REDIS_URL,
# every Puma process and server shares it.
class Visits
  # A waiting patient whose page has not asked for this long has left the waiting room.
  WAITING = 15.seconds
  # How long a visit is kept.
  KEEP = 7.days
  # How many visits the lobby lists.
  LIST = 50
  LOCK = "th:lock"
  UUID = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/

  class Busy < StandardError; end

  def initialize(cache: Rails.cache)
    @cache = cache
  end

  def self.now = (Time.now.to_f * 1000).to_i

  # A new visit with a room of its own. Returns the visit and the key of the
  # patient's link, which is not kept: give it to the patient now.
  def create(patient_name)
    key = SecureRandom.urlsafe_base64(24)
    # A new room for each visit. purpleUMe has nothing to create in advance:
    # the room starts when the first of the two joins.
    visit = Visit.new(id: SecureRandom.uuid, room: "visit-#{SecureRandom.uuid}", patient_name:,
                      state: "scheduled", created_at: self.class.now)
    locked do
      save(visit)
      @cache.write("th:k:#{Digest::SHA256.hexdigest(key)}", visit.id, expires_in: KEEP)
      @cache.write("th:r:#{visit.room}", visit.id, expires_in: KEEP)
      @cache.write("th:visits", [visit.id, *Array(@cache.read("th:visits"))].first(LIST), expires_in: KEEP)
    end
    [visit, key]
  end

  def find(id)
    return nil unless id.is_a?(String) && id.match?(UUID)

    data = @cache.read("th:v:#{id}")
    data ? current(Visit.new(**data)) : nil
  end

  def find_by_room(room)
    id = @cache.read("th:r:#{room}")
    id && find(id)
  end

  # Newest first.
  def all = Array(@cache.read("th:visits")).filter_map { |id| find(id) }

  # The patient opened their link: a new patient session for the visit,
  # which ends the one before, so a forwarded link does not let two people
  # in. Returns "<visit id>.<session>", or nil when the key is wrong or the
  # visit is finished.
  def open_link(key)
    id = @cache.read("th:k:#{Digest::SHA256.hexdigest(key.to_s)}")
    return nil unless id

    locked do
      visit = find(id)
      next nil if visit.nil? || visit.state == "finished"

      session = SecureRandom.alphanumeric(40)
      # A patient who was waiting goes back to the device check.
      save(visit.with(patient_session: session, state: visit.state == "waiting" ? "scheduled" : visit.state))
      "#{visit.id}.#{session}"
    end
  end

  # The visit of a patient session, when it is the newest one.
  def for_patient(value)
    m = /\A(\h{8}-\h{4}-\h{4}-\h{4}-\h{12})\.(\w{40})\z/.match(value.to_s)
    visit = m && find(m[1])
    return nil unless visit&.patient_session

    ActiveSupport::SecurityUtils.secure_compare(visit.patient_session, m[2]) ? visit : nil
  end

  # The waiting page asks every two seconds: in the waiting room, or still there.
  def wait(visit)
    locked do
      now = find(visit.id)
      next now || visit unless now && %w[scheduled waiting].include?(now.state)

      now = now.with(state: "waiting", seen_at: self.class.now)
      save(now)
      now
    end
  end

  # The patient pressed "Leave the waiting room".
  def leave_waiting(visit)
    locked do
      now = find(visit.id)
      save(now.with(state: "scheduled", seen_at: nil)) if now&.state == "waiting"
    end
  end

  # Admits the patient: only a visit whose patient is in the waiting room
  # now. Returns the visit, or why not.
  def admit(id)
    locked do
      visit = find(id)
      next "no such visit" unless visit
      next "The patient is not in the waiting room." unless visit.state == "waiting"

      visit = visit.with(state: "admitted")
      save(visit)
      visit
    end
  end

  # End visit: the link stops working and no more tokens are given.
  def finish(id)
    locked do
      visit = find(id)
      next nil unless visit

      visit = visit.with(state: "finished", patient_session: nil)
      save(visit)
      visit
    end
  end

  # room.started and room.finished: when the call really began and ended.
  # The first start, and the last end: a room can start again when someone
  # rejoins after both had left.
  def record_room(room, what, at)
    locked do
      visit = find_by_room(room)
      next nil unless visit

      visit = what == :started ? visit.with(started_at: visit.started_at || at) : visit.with(finished_at: [at, visit.finished_at || 0].max)
      save(visit)
      visit
    end
  end

  # True the first time an event id is seen: a delivery can arrive twice.
  def once(event_id) = @cache.write("th:e:#{event_id}", true, unless_exist: true, expires_in: KEEP)

  def forget(event_id) = @cache.delete("th:e:#{event_id}")

  private

  # A waiting patient whose page stopped asking is no longer waiting.
  def current(visit)
    return visit unless visit.state == "waiting" && (visit.seen_at || 0) < self.class.now - WAITING.in_milliseconds

    visit.with(state: "scheduled", seen_at: nil)
  end

  def save(visit) = @cache.write("th:v:#{visit.id}", visit.to_h, expires_in: KEEP)

  # Runs the block while holding the lock: waits up to 3 seconds for it, and
  # the lock lets go by itself after 5 seconds if a process dies holding it.
  def locked
    token = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3
    until @cache.write(LOCK, token, unless_exist: true, expires_in: 5.seconds)
      raise Busy, "the visits stayed locked for 3 seconds" if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.02
    end
    begin
      yield
    ensure
      @cache.delete(LOCK) if @cache.read(LOCK) == token
    end
  end
end
