class ApplicationController < ActionController::Base
  # A missing setting is the operator's to fix: say which one.
  rescue_from Purpleume::MissingSetting do |e|
    logger.error(e.message)
    render json: { error: e.message }, status: :internal_server_error
  end

  rescue_from Tickets::Busy do
    render json: { error: "busy, try again" }, status: :service_unavailable
  end

  private

  def tickets = @tickets ||= Tickets.new

  # Trims, drops control characters, and cuts to max characters.
  def clean(value, max)
    value.is_a?(String) ? value.gsub(/[\x00-\x1f\x7f]/, " ").strip[0, max] : ""
  end

  # Ends a call. When it had been answered, closes the room, which
  # disconnects whoever is still in it.
  def end_call(id)
    before = tickets.finish(id)
    return unless before && before["state"] == "accepted"

    Purpleume.api.close_room(Tickets.room_of(id))
  rescue PurpleumeApi::Error => e
    # not_found: nobody is in the room any more.
    logger.error("closing the room failed: #{e.message}") unless e.code == "not_found"
  end
end
