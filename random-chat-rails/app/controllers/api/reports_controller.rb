module Api
  # POST /api/report: the visitor reports the person they are talking to. The
  # server knows who that is from the match, so the browser sends nothing: it
  # cannot report someone it was not paired with.
  class ReportsController < BaseController
    rate_limit to: 5, within: 10.minutes, by: -> { visitor || request.remote_ip }, with: -> { too_many_requests }

    def create
      call = visitor && matchmaker.call(visitor)
      return render(json: { error: "no match" }, status: :not_found) unless call

      Removal.new(matchmaker, purpleume).remove_and_ban(call["room"], call["peer"], call["peer_ip"])
      # A real service keeps reports in a database and reviews them. Here they go to the log.
      Rails.logger.info("report room=#{call["room"]} reporter=#{visitor} reported=#{call["peer"]}")
      head :no_content
    end
  end
end
