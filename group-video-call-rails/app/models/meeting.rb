# Meeting links without a database. A meeting id is ten random characters and
# a MAC of them, made with a key derived from the API key secret, so only this
# server can make an id that passes the check. The room is meet-<random part>
# (ROOM_PREFIX in place of "meet", if you set it).
class Meeting
  # Letters and digits that are hard to mix up when read aloud.
  ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789".chars.freeze
  ID_RE = /\A([a-km-np-z2-9]{10})-([0-9a-f]{12})\z/

  attr_reader :id, :room

  def initialize(id, room)
    @id = id
    @room = room
    freeze
  end

  # A new meeting, like "k7mq2dxp4a-3f9c0a1b2c3d".
  def self.create(secret)
    random = Array.new(10) { ALPHABET[SecureRandom.random_number(ALPHABET.size)] }.join
    new("#{random}-#{tag(secret, random)}", room_of(random))
  end

  # The meeting of an id this server made, or nil for any other string.
  def self.find(secret, id)
    m = ID_RE.match(id.to_s)
    return nil unless m && ActiveSupport::SecurityUtils.secure_compare(tag(secret, m[1]), m[2])

    new(id, room_of(m[1]))
  end

  def self.room_of(random)
    prefix = ENV.fetch("ROOM_PREFIX", "").presence || "meet"
    raise ArgumentError, "ROOM_PREFIX may hold only a-z, 0-9 and -" unless prefix.match?(/\A[a-z0-9][a-z0-9-]{0,50}\z/)

    "#{prefix}-#{random}"
  end
  private_class_method :room_of

  def self.tag(secret, random)
    OpenSSL::HMAC.hexdigest("SHA256", secret, "group-video-call-rails meeting\n#{random}")[0, 12]
  end
  private_class_method :tag

  def to_param = id

  # A display name: without control characters, trimmed, at most 40 characters.
  def self.clean_name(value)
    return "" unless value.is_a?(String) && value.valid_encoding?

    value.gsub(/[\p{Cc}\p{Cf}]/, "").strip[0, 40]
  end
end
