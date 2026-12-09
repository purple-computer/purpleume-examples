# Who is who, from Rails' session. Presenters sign in with PRESENTER_PASSCODE;
# attendees type a name. The role is part of the identity in the room
# (presenter-..., attendee-...), so every page can tell who presents.
module People
  module_function

  # The person behind a request, or nil before they joined. Never read from
  # the request body: the session decides.
  def of(session)
    if (p = session[:presenter]) && ActiveSupport::SecurityUtils.secure_compare(p["check"].to_s, passcode_check)
      { role: "presenter", identity: "presenter-#{p["id"]}", name: p["name"] }
    elsif (a = session[:attendee])
      { role: "attendee", identity: "attendee-#{a["id"]}", name: a["name"] }
    end
  end

  def presenter(name) = { "id" => SecureRandom.hex(12), "name" => name, "check" => passcode_check }

  def attendee(name) = { "id" => SecureRandom.hex(6), "name" => name }

  # A display name of 1 to 40 characters without control characters, or nil.
  def clean_name(value)
    name = value.is_a?(String) ? value.strip : ""
    name if name.length.between?(1, 40) && !name.match?(/\p{Cc}/)
  end

  # Kept with the presenter's session: changing the passcode signs everyone out.
  def passcode_check = OpenSSL::HMAC.hexdigest("SHA256", Purpleume.presenter_passcode, "webinar presenter")[0, 32]
end
