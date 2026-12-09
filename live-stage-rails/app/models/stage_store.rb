# The stage in Rails.cache: who raised a hand and who is on stage. With Redis
# (REDIS_URL) it survives restarts and every Puma process and server sees the
# same stage. Every change happens while holding one lock, so the host
# bringing a viewer on stage and the viewer lowering their hand at the same
# moment never both win.
#
# A viewer is { "id", "name", "state" (audience, raised or stage),
# "stage_identity", "raised_at", "seen" }.
class StageStore
  class Busy < StandardError; end

  # A raised hand whose page has not asked for this long is dropped: they closed the page.
  HAND_TTL = 20
  # How many viewers can be on stage at once, besides the host.
  STAGE_MAX = 3
  # How long a viewer is remembered after their page last asked.
  VIEWER_TTL = 24.hours
  # How many raised hands the host sees at most.
  HANDS_MAX = 50

  # A new identity for one turn on stage. A new one each turn, so that a token
  # from an earlier turn cannot bring the viewer back on stage.
  def self.new_stage_identity(id)
    "#{id}.stage-#{SecureRandom.hex(4)}"
  end

  def initialize(cache)
    @cache = cache
  end

  # The viewer as stored, or a new one in the audience. Also notes that their
  # page is still open, and sets the name when one is given.
  def touch(id, name = nil)
    locked do
      v = viewer(id) || fresh_viewer(id)
      v["seen"] = now
      v["name"] = name unless name.nil?
      save(v)
    end
  end

  # Raises or lowers the hand. A viewer on stage stays on stage.
  def set_hand(id, raised)
    locked do
      v = viewer(id) || fresh_viewer(id)
      v["seen"] = now
      if v["state"] != "stage"
        v["state"] = raised ? "raised" : "audience"
        v["raised_at"] = raised ? (v["raised_at"].nonzero? || now) : 0.0
      end
      save(v)
    end
  end

  # Raised hands of open pages, oldest first, and the viewers on stage.
  def list
    all = active.filter_map { |id| viewer(id) }
    hands = all.select { |v| v["state"] == "raised" && fresh?(v) }.sort_by { |v| v["raised_at"] }
    { hands: hands.first(HANDS_MAX), stage: all.select { |v| v["state"] == "stage" } }
  end

  # Moves a viewer whose hand is up to the stage, with identity as their stage
  # identity. Returns :ok, :not_raised (the hand is not up any more) or :full.
  def bring(id, identity)
    locked do
      v = viewer(id)
      next :not_raised if v.nil? || v["state"] != "raised" || !fresh?(v)
      next :full if list[:stage].size >= STAGE_MAX

      save(v.merge("state" => "stage", "stage_identity" => identity, "raised_at" => 0.0))
      :ok
    end
  end

  # Back to the audience. Returns the stage identity they had, or nil if they were not on stage.
  def send_back(id)
    locked do
      v = viewer(id)
      next nil if v.nil? || v["state"] != "stage"

      save(v.merge("state" => "audience", "stage_identity" => ""))
      v["stage_identity"]
    end
  end

  private

  def fresh_viewer(id)
    { "id" => id, "name" => "", "state" => "audience", "stage_identity" => "", "raised_at" => 0.0 }
  end

  def viewer(id)
    v = @cache.read("viewer/#{id}")
    v.is_a?(Hash) ? v : nil
  end

  # Saves the viewer, and keeps the list of raised hands and guests in step. Call inside the lock.
  def save(v)
    @cache.write("viewer/#{v["id"]}", v, expires_in: VIEWER_TTL)
    ids = active.reject { |id| id == v["id"] || viewer(id).nil? }
    ids << v["id"] if v["state"] != "audience"
    @cache.write("active", ids)
    v
  end

  # The ids of viewers whose hand is up or who are on stage.
  def active
    @cache.read("active") || []
  end

  def fresh?(v)
    now - v["seen"] <= HAND_TTL
  end

  def now
    Time.now.to_f
  end

  # Runs the block holding the stage's lock, a cache write that only one
  # process can make (SET NX on Redis). It frees itself after 5 seconds if a
  # process dies while holding it.
  def locked
    owner = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3
    until @cache.write("lock", owner, unless_exist: true, expires_in: 5.seconds)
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
