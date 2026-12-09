# The attendance report, from participant.joined and participant.left, in
# Rails.cache.
class Attendance
  KEEP = 30.days
  MAX_ENTRIES = 5000

  def initialize(cache: Rails.cache)
    @cache = cache
  end

  # Applies an event once (deliveries can repeat). Returns false for a repeat.
  def record(event_id, kind, identity, name, at)
    CacheLock.hold(@cache) do
      next false unless @cache.write("wb:evt:#{event_id}", true, unless_exist: true, expires_in: KEEP)

      entries = [*Array(@cache.read("wb:attendance")), { "kind" => kind, "identity" => identity, "name" => name, "at" => at }]
      @cache.write("wb:attendance", entries.last(MAX_ENTRIES), expires_in: KEEP)
      true
    end
  end

  # Who came, when, and for how long. Events can arrive out of order, so they
  # are sorted first (a join before a leave at the same second).
  def summary
    entries = Array(@cache.read("wb:attendance")).sort_by { |e| [e["at"], e["kind"] == "joined" ? 0 : 1] }
    since = {}
    entries.each_with_object({}) do |e, people|
      id = e["identity"]
      person = people[id] ||= { identity: id, name: e["name"], first_joined: e["at"], seconds: 0, present: false }
      person[:name] = e["name"] unless e["name"].empty?
      if e["kind"] == "joined"
        since[id] = e["at"]
        person[:present] = true
      else
        person[:seconds] += e["at"] - since.delete(id) if since.key?(id)
        person[:present] = false
      end
    end.values
  end
end
