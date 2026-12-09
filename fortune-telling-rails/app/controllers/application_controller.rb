class ApplicationController < ActionController::Base
  # Pages and the JSON the pages ask for share the session cookie and Rails'
  # CSRF check: the pages send the token from csrf_meta_tags in X-CSRF-Token.
  protect_from_forgery with: :exception

  rescue_from MissingSetting do |e|
    Rails.logger.error(e.message)
    render json: { error: e.message }, status: :internal_server_error
  end

  rescue_from ActionController::InvalidAuthenticityToken do
    render json: { error: "Reload the page and try again." }, status: :unprocessable_content
  end

  private

  def now_ms = (Time.now.to_f * 1000).to_i

  # Counted per client (or reader) and per IP address, as in the other
  # versions of this example; Rails' rate_limit keeps the counts in Rails.cache.
  def too_many
    render json: { error: "too many requests, slow down" }, status: :too_many_requests
  end
end
