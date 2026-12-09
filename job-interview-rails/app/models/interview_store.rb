# Interviews, their scorecards and recordings, in Rails.cache (Redis in
# production) as plain hashes. Changes to one interview happen under a lock on
# it, so two interviewers saving at the same moment do not overwrite each other.
#
# An interview: id, room, candidate_name, position, created_at, consent_at,
# recording { "state", "files", "error" }, finished_at, scorecards
# { identity => { "name", "scores", "notes", "updated_at" } }. Times are in milliseconds.
class InterviewStore
  class Busy < StandardError; end

  CRITERIA = ["Communication", "Problem solving", "Role knowledge", "Collaboration"].freeze
  ID = /\A\h{10}\z/
  # How long an interview is kept.
  KEEP = 30.days

  def self.now
    (Time.now.to_r * 1000).to_i
  end

  def initialize(cache)
    @cache = cache
  end

  # Schedules an interview. The room is made here, never by the browser.
  def create(candidate_name, position)
    id = SecureRandom.hex(5)
    interview = {
      "id" => id, "room" => "interview-#{id}", "candidate_name" => candidate_name, "position" => position,
      "created_at" => self.class.now, "consent_at" => nil, "recording" => { "state" => "off", "files" => [] },
      "finished_at" => nil, "scorecards" => {}
    }
    @cache.write("interview/#{id}", interview, expires_in: KEEP)
    # The newest 200 are listed.
    locked("list") { @cache.write("interviews", [id, *(@cache.read("interviews") || [])].first(200), expires_in: KEEP) }
    interview
  end

  def get(id)
    id.is_a?(String) && ID.match?(id) ? @cache.read("interview/#{id}") : nil
  end

  # The interview of a room name, or nil.
  def of_room(room)
    m = /\Ainterview-(\h{10})\z/.match(room.to_s)
    m && get(m[1])
  end

  # Newest first.
  def list
    (@cache.read("interviews") || []).filter_map { |id| get(id) }
  end

  # Changes an interview under its lock: the block gets the interview and
  # returns it changed. Returns the stored interview, or nil when there is none.
  def update(id)
    locked(id) do
      interview = get(id)
      next nil unless interview

      interview = yield interview
      @cache.write("interview/#{id}", interview, expires_in: KEEP)
      interview
    end
  end

  # True the first time an event id is seen: deliveries can repeat.
  def first_delivery?(event_id)
    @cache.write("webhook-event/#{event_id}", true, unless_exist: true, expires_in: 7.days)
  end

  # A scorecard from the browser, checked: known criteria, whole scores 1 to 5,
  # notes up to 5,000 characters. Returns the card or nil.
  def self.clean_scorecard(input, name)
    return nil unless input.is_a?(Hash) && input["notes"].is_a?(String) && input["notes"].length <= 5000

    scores = input["scores"]
    return nil unless scores.is_a?(Hash)
    return nil unless scores.all? { |k, v| CRITERIA.include?(k) && v.is_a?(Integer) && v.between?(1, 5) }

    { "name" => name, "scores" => scores.to_h, "notes" => input["notes"], "updated_at" => now }
  end

  # The average of each criterion over the interviewers who scored it.
  def self.summary(interview)
    CRITERIA.to_h do |criterion|
      given = interview["scorecards"].values.filter_map { |card| card["scores"][criterion] }
      [criterion, { average: given.empty? ? nil : (given.sum.to_f / given.size).round(1), count: given.size }]
    end
  end

  # Trimmed text of 1 to max characters without control characters, or nil.
  def self.clean_text(value, max)
    text = value.is_a?(String) ? value.strip : ""
    text.present? && text.length <= max && !text.match?(/[\x00-\x1f\x7f]/) ? text : nil
  end

  private

  # A cache write that only one process can make (SET NX on Redis), held for
  # at most 5 seconds; waits up to 3 seconds for it.
  def locked(name)
    key = "lock/#{name}"
    owner = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3
    until @cache.write(key, owner, unless_exist: true, expires_in: 5.seconds)
      raise Busy if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.05
    end
    begin
      yield
    ensure
      @cache.delete(key) if @cache.read(key) == owner
    end
  end
end
