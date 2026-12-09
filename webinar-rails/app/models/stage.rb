# The questions on stage and their upvotes, in Rails.cache, changed under
# CacheLock.
#
# Keys: wb:stage (the questions, oldest first) and wb:votes:<key> (the
# identities that upvoted one question).
class Stage
  KEEP = 7.days
  MAX_QUESTIONS = 200

  def initialize(cache: Rails.cache)
    @cache = cache
  end

  # The questions on stage, each with its upvote count.
  def questions = Array(@cache.read("wb:stage")).map { |q| q.merge("votes" => votes(q["key"])) }

  # Puts a question on stage once. Returns the question and whether it was
  # new (only a new one is sent to the room), or nil when the stage is full.
  def approve(key, text, asker, by)
    CacheLock.hold(@cache) do
      stage = Array(@cache.read("wb:stage"))
      if (q = stage.find { |x| x["key"] == key })
        next [q.merge("votes" => votes(key)), false]
      end
      next nil if stage.size >= MAX_QUESTIONS

      question = { "key" => key, "text" => text, "asker" => asker, "approvedBy" => by, "at" => (Time.now.to_f * 1000).to_i }
      @cache.write("wb:stage", [*stage, question], expires_in: KEEP)
      [question.merge("votes" => 0), true]
    end
  end

  # One upvote per identity: the new count, nil for no such question, false
  # for a second vote.
  def vote(key, identity)
    CacheLock.hold(@cache) do
      next nil unless Array(@cache.read("wb:stage")).any? { |q| q["key"] == key }

      voters = Array(@cache.read("wb:votes:#{key}"))
      next false if voters.include?(identity)

      @cache.write("wb:votes:#{key}", [*voters, identity], expires_in: KEEP)
      voters.size + 1
    end
  end

  private

  def votes(key) = Array(@cache.read("wb:votes:#{key}")).size
end
