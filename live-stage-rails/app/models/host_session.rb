# The host's sign-in, a stand-in for your own: one shared passcode
# (HOST_PASSCODE) and a signed cookie that lasts 12 hours. The key is derived
# from the API key secret and the passcode, so changing either signs every
# host out. Replace it with your own sign-in (Rails' authentication
# generator, for example).
class HostSession
  COOKIE = "live-stage-host"
  DURATION = 12.hours

  def initialize(api_secret, passcode)
    @api_secret = api_secret
    @passcode = passcode
  end

  # The cookie value for a right passcode, or nil.
  def sign_in(given, now: Time.now.to_i)
    return nil unless given.is_a?(String) && same?(given, @passcode)

    until_at = now + DURATION.to_i
    "#{until_at}.#{sign(until_at.to_s)}"
  end

  # True for a valid, unexpired host cookie value.
  def valid?(value, now: Time.now.to_i)
    m = /\A(\d+)\.([\w-]+)\z/.match(value.to_s)
    return false if m.nil? || m[1].to_i < now

    same?(m[2], sign(m[1]))
  end

  private

  def sign(until_at)
    key = OpenSSL::HMAC.digest("SHA256", @api_secret, "live-stage-host:#{@passcode}")
    Base64.urlsafe_encode64(OpenSSL::HMAC.digest("SHA256", key, "host:#{until_at}"), padding: false)
  end

  # Compares digests, so the time taken says nothing about the passcode.
  def same?(a, b)
    ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.hexdigest(a), Digest::SHA256.hexdigest(b))
  end
end
