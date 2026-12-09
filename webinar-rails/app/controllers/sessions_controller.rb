# Joining as an attendee with a name, and the presenters' sign-in. Both start
# a new session, so the answer carries the new CSRF token.
class SessionsController < ApplicationController
  TOO_MANY = -> { render json: { error: "too many requests, slow down" }, status: :too_many_requests }

  # Nobody can try passcodes quickly.
  rate_limit to: 10, within: 10.minutes, only: :sign_in, with: TOO_MANY
  rate_limit to: 20, within: 10.minutes, only: :join, with: TOO_MANY

  # POST /api/attendee {"name"}
  def join
    name = People.clean_name(params[:name])
    return render json: { error: "Enter your name (up to 40 characters)." }, status: :unprocessable_content unless name

    # Here anyone with the address can attend. Check your registration list here if you need one.
    reset_session
    session[:attendee] = People.attendee(name)
    render json: { name:, csrfToken: form_authenticity_token }
  end

  # POST /api/presenter/session {"name", "passcode"}
  def sign_in
    unless same?(params[:passcode].to_s, Purpleume.presenter_passcode)
      return render json: { error: "wrong passcode" }, status: :unauthorized
    end

    name = People.clean_name(params[:name]) || "Presenter"
    reset_session
    session[:presenter] = People.presenter(name)
    render json: { name:, csrfToken: form_authenticity_token }
  end

  # DELETE /api/presenter/session
  def sign_out
    reset_session
    render json: { ok: true, csrfToken: form_authenticity_token }
  end

  private

  # Compares digests, so the time taken says nothing about the passcode.
  def same?(given, expected)
    ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.hexdigest(given), Digest::SHA256.hexdigest(expected))
  end
end
