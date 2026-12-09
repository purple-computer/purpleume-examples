# POST /api/report {"id": "..."}: the user reports the person they are (or
# just were) in a call with. The server takes that person from the stored
# call, not from the browser, so nobody can report someone they did not talk to.
class ReportsController < ApplicationController
  include SignedIn

  # How long the two cannot call each other after a report. Your app may unmatch them for good.
  BLOCK = 30.days

  limit_per_user to: 5, within: 10.minutes

  def create
    id = CallsController.call_id(params[:id])
    call = id && Purpleume.calls.get(id)
    peer = call&.peer_of(current_user)
    return render json: { error: "no such call" }, status: :not_found unless peer

    # The two cannot call each other any more. This comes first, so that it
    # holds even if the request below fails.
    Purpleume.calls.block(current_user, peer, BLOCK)
    begin
      # Out of the room now, and kept out of it until their token expires.
      Purpleume.api.remove_participant(call.id, peer, ban: true)
    rescue PurpleumeApi::Error => e
      # not_found: they had already left.
      raise unless e.code == "not_found"
    ensure
      # After the removal, so that their page hears "removed" from the room
      # before it hears "ended" from the server.
      Purpleume.calls.finish(call.id, "reported", current_user)
    end

    # A real service keeps reports in a database and reviews them. Here they go to the log.
    logger.info("report call=#{call.id} reporter=#{current_user} reported=#{peer}")
    head :no_content
  end
end
