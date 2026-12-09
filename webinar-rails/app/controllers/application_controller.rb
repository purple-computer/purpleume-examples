class ApplicationController < ActionController::Base
  # A missing setting is the operator's to fix: say which one.
  rescue_from Purpleume::MissingSetting do |e|
    logger.error(e.message)
    render json: { error: e.message }, status: :internal_server_error
  end

  rescue_from CacheLock::Busy do
    render json: { error: "busy, try again" }, status: :service_unavailable
  end

  helper_method :person

  private

  # The person of this session (see People), or nil.
  def person = @person ||= People.of(session)

  # The webinar's routes: only for someone who joined (an attendee) or signed in (a presenter).
  def require_person
    render json: { error: "join first" }, status: :unauthorized unless person
  end
end
