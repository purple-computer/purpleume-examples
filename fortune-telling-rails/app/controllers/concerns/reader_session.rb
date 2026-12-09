# The reader's mock sign-in: one passcode, CONSULTANT_PASSCODE, and the Rails
# session. The session keeps a digest of the passcode, so changing the
# passcode signs the reader out. Replace it with your real sign-in (see the README).
module ReaderSession
  extend ActiveSupport::Concern

  SESSION_LENGTH = 12.hours

  private

  def reader_passcode
    passcode = Rails.configuration.x.reading.passcode
    raise MissingSetting, "Set CONSULTANT_PASSCODE to at least 12 characters (see .env.example)." if passcode.length < 12

    passcode
  end

  def passcode_digest = OpenSSL::HMAC.hexdigest("SHA256", reader_passcode, "fortune-telling reader")

  # Compares digests, so that the time taken says nothing about the passcode.
  def same_passcode?(given)
    OpenSSL.fixed_length_secure_compare(OpenSSL::Digest::SHA256.digest(given.to_s), OpenSSL::Digest::SHA256.digest(reader_passcode))
  end

  def sign_in_reader
    reset_session
    session[:reader] = { "digest" => passcode_digest, "until" => SESSION_LENGTH.from_now.to_i }
  end

  def reader?
    r = session[:reader]
    r.is_a?(Hash) && r["until"].to_i > Time.now.to_i &&
      OpenSSL.fixed_length_secure_compare(r["digest"].to_s.ljust(64)[0, 64], passcode_digest)
  end
end
