# Classes, sessions and who may speak, in Rails.cache (Redis in production, so
# every server process sees the same classes). Each fact is its own key that
# expires with the class, so two requests at the same moment never overwrite
# each other.
class ClassStore
  # How long a class and its sessions are kept.
  CLASS_TTL = 6.hours
  # The teacher's identity. One teacher per class, and one room per class.
  TEACHER_IDENTITY = "teacher"
  # Longest display name a student can give, in characters.
  MAX_NAME_LENGTH = 40
  # Letters and digits that are hard to mix up when read aloud or copied.
  CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  CODE = /\A[A-HJ-NP-Z2-9]{6}\z/
  UUID = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/

  # A class code to give to students, like "K7MQ2D".
  def self.new_code
    Array.new(6) { CODE_ALPHABET[SecureRandom.random_number(CODE_ALPHABET.size)] }.join
  end

  def self.code?(s)
    s.is_a?(String) && CODE.match?(s)
  end

  # A student's display name as the class will see it: control and format
  # characters removed, spaces collapsed, at most MAX_NAME_LENGTH characters.
  # Empty when nothing usable is left. The page shows it as text, never as HTML.
  def self.clean_name(input)
    return "" unless input.is_a?(String) && input.valid_encoding?

    text = input.unicode_normalize(:nfc).gsub(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/, "").gsub(/\s+/, " ").strip
    text[0, MAX_NAME_LENGTH].strip
  end

  def initialize(cache)
    @cache = cache
  end

  # Starts a class with a new code and room name. Returns the code.
  def create
    until_at = Time.now.to_i + CLASS_TTL.to_i
    loop do
      code = self.class.new_code
      # unless_exist writes only when the key is free, so two classes never share a code.
      return code if @cache.write("class/#{code}", { "room" => "class-#{SecureRandom.uuid}", "until" => until_at }, unless_exist: true, expires_in: CLASS_TTL)
    end
  end

  # The class ({ "room", "until" }), or nil when there is none with this code (or it has ended).
  def get(code)
    klass = @cache.read("class/#{code}")
    klass if klass.is_a?(Hash) && klass["until"] > Time.now.to_i
  end

  # Forgets the class. Its students and who was allowed to speak go with it,
  # since they are keyed by its room.
  def finish(code)
    @cache.delete("class/#{code}")
  end

  # Adds a student with a new identity. Others in the class see the identity, so it is not the cookie.
  def add_student(code)
    klass = get(code) or return nil
    identity = "s-#{SecureRandom.uuid}"
    @cache.write("student/#{klass["room"]}/#{identity}", true, expires_in: left(klass))
    identity
  end

  def student?(code, identity)
    klass = get(code)
    klass.present? && @cache.read("student/#{klass["room"]}/#{identity}") == true
  end

  def set_allowed(code, identity, allowed)
    klass = get(code) or return
    key = "allowed/#{klass["room"]}/#{identity}"
    allowed ? @cache.write(key, true, expires_in: left(klass)) : @cache.delete(key)
  end

  def allowed?(code, identity)
    klass = get(code)
    klass.present? && @cache.read("allowed/#{klass["room"]}/#{identity}") == true
  end

  # Starts a session and returns its id, the value of the cookie. The cookie
  # is a random id; the session itself ({ "role", "code", "identity", "name" })
  # stays on the server.
  def start_session(session)
    id = SecureRandom.uuid
    @cache.write("session/#{id}", session.stringify_keys, expires_in: CLASS_TTL)
    id
  end

  def session(id)
    return nil unless id.is_a?(String) && UUID.match?(id)

    s = @cache.read("session/#{id}")
    s if s.is_a?(Hash)
  end

  def end_session(id)
    @cache.delete("session/#{id}") if id.is_a?(String) && UUID.match?(id)
  end

  private

  def left(klass)
    [klass["until"] - Time.now.to_i, 1].max.seconds
  end
end
