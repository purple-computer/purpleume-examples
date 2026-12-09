# This application's own keys, derived from the API key secret: the
# interviewers' session cookie and the key of the candidate's link. Nothing
# else needs configuring, and nothing of either is stored.
class Keys
  COOKIE = "job-interview-session"
  SESSION = 12.hours

  def initialize(api_secret)
    @api_secret = api_secret
  end

  # The key in the candidate's link: an HMAC of the interview id.
  def candidate_key(interview_id)
    mac("candidate", interview_id)
  end

  def candidate_key?(interview_id, given)
    given.is_a?(String) && ActiveSupport::SecurityUtils.secure_compare(candidate_key(interview_id), given)
  end

  # The cookie value of a signed-in interviewer: identity, name and expiry, with a MAC.
  def session_value(identity, name, now: Time.now.to_i)
    body = "#{identity}.#{Base64.urlsafe_encode64(name, padding: false)}.#{now + SESSION.to_i}"
    "#{body}.#{mac("session", body)}"
  end

  # The signed-in interviewer of a cookie value: { "id", "name" } or nil.
  def interviewer_of(value, now: Time.now.to_i)
    m = /\A(interviewer-\h{8}-\h{4}-\h{4}-\h{4}-\h{12})\.([\w-]*)\.(\d+)\.([\w-]{43})\z/.match(value.to_s)
    return nil if m.nil? || m[3].to_i < now
    return nil unless ActiveSupport::SecurityUtils.secure_compare(mac("session", "#{m[1]}.#{m[2]}.#{m[3]}"), m[4])

    { "id" => m[1], "name" => Base64.urlsafe_decode64(m[2]).force_encoding(Encoding::UTF_8) }
  end

  # Compares two strings by their MACs, so the time taken says nothing about either.
  def same?(given, expected)
    ActiveSupport::SecurityUtils.secure_compare(mac("compare", expected), mac("compare", given))
  end

  private

  def mac(kind, data)
    Base64.urlsafe_encode64(OpenSSL::HMAC.digest("SHA256", @api_secret, "job-interview-rails\n#{kind}\n#{data}"), padding: false)
  end
end
