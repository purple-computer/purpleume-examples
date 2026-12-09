# The consultant's sign-in: one passcode (CONSULTANT_PASSCODE) and a cookie
# signed with it. It stands in for your real sign-in (Rails' authentication
# generator, for example). Changing the passcode signs everyone out.
class ConsultantSession
  COOKIE = "paid-consultation-consultant"
  DURATION = 12.hours

  def initialize(passcode)
    @passcode = passcode
  end

  # The cookie value for a right passcode, or nil.
  def sign_in(given, now: Time.now.to_i)
    return nil unless given.is_a?(String) && same?(given, @passcode)

    until_at = now + DURATION.to_i
    "#{until_at}.#{sign(until_at.to_s)}"
  end

  # True for a valid, unexpired consultant cookie value.
  def valid?(value, now: Time.now.to_i)
    m = /\A(\d+)\.([\w-]+)\z/.match(value.to_s)
    return false if m.nil? || m[1].to_i < now

    same?(m[2], sign(m[1]))
  end

  private

  def sign(value)
    Base64.urlsafe_encode64(OpenSSL::HMAC.digest("SHA256", @passcode, "paid-consultation consultant\n#{value}"), padding: false)
  end

  # Compares digests, so the time taken says nothing about the passcode.
  def same?(a, b)
    ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.hexdigest(a), Digest::SHA256.hexdigest(b))
  end
end
