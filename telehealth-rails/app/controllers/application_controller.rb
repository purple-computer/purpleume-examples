class ApplicationController < ActionController::Base
  # A missing setting is the operator's to fix: say which one.
  rescue_from Purpleume::MissingSetting do |e|
    logger.error(e.message)
    render json: { error: e.message }, status: :internal_server_error
  end

  rescue_from Visits::Busy do
    render json: { error: "busy, try again" }, status: :service_unavailable
  end

  private

  def visits = @visits ||= Visits.new
end
