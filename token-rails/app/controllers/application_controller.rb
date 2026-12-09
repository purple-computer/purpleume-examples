# frozen_string_literal: true

class ApplicationController < ActionController::Base
  # JSON requests from the page carry the X-CSRF-Token header from the meta tag.
  protect_from_forgery with: :exception

  rescue_from ActionController::InvalidAuthenticityToken do
    render_error :unprocessable_content, "reload the page and try again"
  end

  private

  def current_user
    @current_user ||= User.from_session(session[:user])
  end

  def settings
    Rails.configuration.x.purpleume
  end

  # The secret and the host passcode are needed for sign-in and tokens.
  def require_settings
    return if PurpleumeToken.valid_secret?(settings.api_secret) && settings.host_passcode.length >= 12

    render_error :internal_server_error,
      "Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server"
  end

  def require_user
    render_error :unauthorized, "sign in first" unless current_user
  end

  def render_error(status, message)
    response.headers["Cache-Control"] = "no-store"
    render json: { error: message }, status:
  end
end
