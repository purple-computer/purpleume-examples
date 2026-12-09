# frozen_string_literal: true

# A stand-in for Devise or your identity provider: a passcode per role.
class SessionsController < ApplicationController
  NAME_MAX = 40

  before_action :require_settings, only: :create

  # POST /session {"name", "passcode"}
  def create
    name = params[:name].is_a?(String) ? params[:name].strip : ""
    if name.empty? || name.length > NAME_MAX || name.match?(/[\x00-\x1f\x7f]/)
      return render_error(:bad_request, "name: 1 to #{NAME_MAX} characters")
    end

    role = role_for(params[:passcode].to_s)
    return render_error(:unauthorized, "wrong passcode") unless role

    # The identity is made here once and kept in the session, so every token
    # of this sign-in, and every reconnect, is the same participant.
    user = User.new(id: "user-#{SecureRandom.hex(6)}", name:, role:)
    reset_session
    session[:user] = user.to_h.stringify_keys
    response.headers["Cache-Control"] = "no-store"
    # reset_session drops the old CSRF token: the page takes the new one.
    render json: { identity: user.id, name:, role:, rooms: settings.rooms, csrfToken: form_authenticity_token }
  end

  # DELETE /session
  def destroy
    reset_session
    head :no_content
  end

  private

  def role_for(passcode)
    return "host" if same?(passcode, settings.host_passcode)
    return "viewer" if settings.viewer_passcode.length >= 12 && same?(passcode, settings.viewer_passcode)

    nil
  end

  # Compares digests, so the time taken says nothing about the passcode.
  def same?(given, expected)
    ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.digest(given), Digest::SHA256.digest(expected))
  end
end
