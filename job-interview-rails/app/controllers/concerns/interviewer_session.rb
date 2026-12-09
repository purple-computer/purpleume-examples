# The interviewers' stand-in sign-in: a cookie with their identity, name and
# expiry, signed with a key derived from the API key secret (see Keys).
module InterviewerSession
  extend ActiveSupport::Concern

  included do
    include ActionController::Cookies
  end

  private

  def keys
    @keys ||= Keys.new(ENV.fetch("PURPLEUME_API_SECRET", ""))
  end

  # The signed-in interviewer: { "id", "name" }, or nil.
  def interviewer
    return @interviewer if defined?(@interviewer)

    @interviewer = keys.interviewer_of(cookies[Keys::COOKIE])
  end
end
